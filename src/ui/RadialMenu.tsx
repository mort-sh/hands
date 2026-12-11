import {
  BringToFront,
  CaretsToAxisDashedHorizontal,
  CaretsToAxisDashedVertical,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Contrast,
  Copy,
  Crop,
  Droplet,
  Ellipsis,
  Focus,
  FolderOpen,
  GraduationCap,
  House,
  Images,
  LayoutGrid,
  Link,
  ListChecks,
  Lock,
  Magnet,
  Maximize,
  Pause,
  Plus,
  Redo2,
  RotateCw,
  Scaling,
  SendToBack,
  Settings2,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  ZoomIn,
} from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { RADIAL_CHIP_RADIUS, type RadialView } from '../engine/radial';
import { useApp, useStore } from './context';
import { captureOpener } from './focusReturn';

const ICON: Record<string, ReactNode> = {
  more: <Ellipsis />,
  rotate: <RotateCw />,
  front: <BringToFront />,
  scale: <Scaling />,
  delete: <Trash2 />,
  duplicate: <Copy />,
  back: <SendToBack />,
  opacity: <Droplet />,
  'zoom-selection': <Focus />,
  'flip-h': <CaretsToAxisDashedVertical />,
  'flip-v': <CaretsToAxisDashedHorizontal />,
  grayscale: <Contrast />,
  crop: <Crop />,
  lock: <Lock />,
  'select-more': <ListChecks />,
  arrange: <LayoutGrid />,
  fit: <Maximize />,
  zoom: <ZoomIn />,
  redo: <Redo2 />,
  'select-area': <SquareDashedMousePointer />,
  add: <Plus />,
  'arrange-all': <LayoutGrid />,
  undo: <Undo2 />,
  samples: <Images />,
  paste: <ClipboardPaste />,
  'add-files': <FolderOpen />,
  'add-url': <Link />,
  snap: <Magnet />,
  'select-all': <ListChecks />,
  'next-board': <ChevronRight />,
  settings: <Settings2 />,
  'quick-tutorial': <GraduationCap />,
  pause: <Pause />,
  'prev-board': <ChevronLeft />,
  'reset-view': <House />,
};

const SCRUB_NAME = { opacity: 'Opacity', scale: 'Scale', rotate: 'Rotate', zoom: 'Zoom' } as const;
/** Wedge geometry (px from the centre): from the centre disc to just inside the chips. */
const WEDGE_R0 = 38;
const WEDGE_R1 = 116;
const BOX = 2 * 132;

function wedgePath(angle: number, n: number): string {
  const h = Math.PI / n;
  const pt = (a: number, r: number) => `${(132 + Math.sin(a) * r).toFixed(1)} ${(132 - Math.cos(a) * r).toFixed(1)}`;
  return `M ${pt(angle - h, WEDGE_R0)} L ${pt(angle - h, WEDGE_R1)} A ${WEDGE_R1} ${WEDGE_R1} 0 0 1 ${pt(angle + h, WEDGE_R1)} L ${pt(angle + h, WEDGE_R0)} A ${WEDGE_R0} ${WEDGE_R0} 0 0 0 ${pt(angle - h, WEDGE_R0)} Z`;
}

/**
 * Radial (pie) menu chrome (docs/TEST_API.md §12.4). Renders the core's coarse store only; the scrub
 * readout is written straight into the DOM (no React render per value). The ring is inert outside
 * the click phase (the input that opened it keeps driving it); in the click phase a full-viewport
 * backdrop consumes the outside press that closes it.
 */
export function RadialMenu() {
  const app = useApp();
  const radial = app.hands.radial;
  const view = useStore(radial.store);
  const rootRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);
  const open = view !== null;

  useEffect(
    () =>
      radial.listenScrub((text) => {
        if (valueRef.current) valueRef.current.textContent = text;
      }),
    [radial],
  );

  // Focus: the menu takes it while it is clickable; the opener gets it back on close.
  useEffect(() => {
    if (!open) return;
    return captureOpener();
  }, [open]);
  const clickable = view?.phase === 'click';
  useLayoutEffect(() => {
    if (clickable) rootRef.current?.focus({ preventScroll: true });
  }, [clickable, view?.level]);
  // The readout is filled imperatively; seed it when the scrub panel mounts.
  useLayoutEffect(() => {
    if (view?.scrub && valueRef.current) valueRef.current.textContent = radial.scrubText;
  }, [view?.scrub, radial]);

  if (!view) return null;
  return <RadialBody view={view} rootRef={rootRef} valueRef={valueRef} />;
}

function RadialBody({
  view,
  rootRef,
  valueRef,
}: {
  view: RadialView;
  rootRef: React.RefObject<HTMLDivElement | null>;
  valueRef: React.RefObject<HTMLSpanElement | null>;
}) {
  const app = useApp();
  const radial = app.hands.radial;
  const { phase, centre, slices } = view;
  const click = phase === 'click';
  const scrub = view.scrub;
  const n = slices.length;
  const hi = view.highlighted ? slices.find((s) => s.id === view.highlighted) : undefined;
  const centreLabel = hi ? hi.label : scrub ? SCRUB_NAME[scrub.id] : view.level === 2 ? (view.parent === 'add' ? 'Add' : 'More') : view.context === 'item' ? 'Image' : 'Board';
  const showRing = !scrub;
  const chipEls = useRef<(HTMLButtonElement | null)[]>([]);

  // Chip rects for the hand layer (the cursor is kept off the highlighted chip, §12.8): from the
  // ring geometry and each chip's layout size, so the open animation's scale does not skew them.
  useLayoutEffect(() => {
    if (!showRing) return;
    radial.setChipRects(
      slices.map((s, i) => {
        const el = chipEls.current[i];
        const cx = centre.x + Math.sin(s.angle) * RADIAL_CHIP_RADIUS;
        const cy = centre.y - Math.cos(s.angle) * RADIAL_CHIP_RADIUS;
        const hw = (el?.offsetWidth ?? 52) / 2;
        const hh = (el?.offsetHeight ?? 40) / 2;
        return { left: cx - hw, top: cy - hh, right: cx + hw, bottom: cy + hh };
      }),
    );
  }, [radial, slices, centre.x, centre.y, showRing]);

  // Hand arming: the highlighted chip's border fills (--arm), written without React renders.
  useEffect(
    () =>
      radial.listenArm((index, progress) => {
        const els = chipEls.current;
        for (let k = 0; k < els.length; k++) els[k]?.style.setProperty('--arm', k === index ? String(progress) : '0');
      }),
    [radial],
  );

  return (
    <>
    <div
      ref={rootRef}
      role="menu"
      aria-label={view.context === 'item' ? 'Image actions' : 'Board actions'}
      aria-orientation="vertical"
      tabIndex={-1}
      data-testid="radial-menu"
      data-state="open"
      data-context={view.context}
      data-level={view.level}
      data-phase={phase}
      data-source={view.source}
      // Outside the click phase the input that opened it drives it: not focusable, not a hand surface.
      inert={!click}
      className={cn('fixed inset-0 z-40 outline-none', click ? 'pointer-events-auto' : 'pointer-events-none')}
      style={click ? undefined : { inset: 'auto', left: centre.x - BOX / 2, top: centre.y - BOX / 2, width: BOX, height: BOX }}
      onKeyDown={(e) => {
        if (radial.key(e.key, e.shiftKey)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {click ? (
        // Outside press closes the menu and is consumed (never reaches the board).
        <div
          className="absolute inset-0"
          aria-hidden
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            radial.close(false);
          }}
        />
      ) : null}
      {showRing ? (
        <div
          className="absolute motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-90 motion-safe:duration-[120ms]"
          style={click ? { left: centre.x - BOX / 2, top: centre.y - BOX / 2, width: BOX, height: BOX } : { inset: 0 }}
          aria-hidden={!click || undefined}
        >
          {/* Backdrop of the ring: near-opaque and blurred, so no image text shows through (§12.4.7). */}
          <div
            className="pointer-events-none absolute rounded-full bg-[oklch(0.16_0.01_265/0.9)] backdrop-blur-md"
            style={{ left: 132 - WEDGE_R1, top: 132 - WEDGE_R1, width: WEDGE_R1 * 2, height: WEDGE_R1 * 2 }}
            aria-hidden
          />
          <svg className="pointer-events-none absolute inset-0" width={BOX} height={BOX} aria-hidden>
            <circle cx={132} cy={132} r={WEDGE_R1} className="fill-none stroke-[var(--hairline)]" />
            {hi ? (
              <path
                d={wedgePath(hi.angle, n)}
                className={cn(hi.enabled ? 'fill-primary/18 stroke-primary/60' : 'fill-muted-foreground/10 stroke-muted-foreground/40')}
                strokeWidth={1.5}
              />
            ) : null}
          </svg>
          <div
            data-testid="radial-centre"
            className="island radial-chip absolute flex items-center justify-center rounded-full px-1 text-center text-[11px] leading-tight font-semibold text-foreground"
            style={{ left: 132 - 36, top: 132 - 36, width: 72, height: 72 }}
          >
            {centreLabel}
          </div>
          {slices.map((s, i) => {
            const x = 132 + Math.sin(s.angle) * RADIAL_CHIP_RADIUS;
            const y = 132 - Math.cos(s.angle) * RADIAL_CHIP_RADIUS;
            const lit = s.id === view.highlighted;
            const armed = s.id === view.armed;
            return (
              <button
                key={s.id}
                ref={(el) => {
                  chipEls.current[i] = el;
                }}
                type="button"
                role="menuitem"
                data-testid="radial-item"
                data-slice={s.id}
                data-index={i}
                data-kind={s.kind}
                data-highlighted={lit ? 'true' : 'false'}
                data-armed={armed ? 'true' : undefined}
                aria-disabled={!s.enabled || undefined}
                aria-haspopup={s.kind === 'submenu' ? 'menu' : undefined}
                tabIndex={lit ? 0 : -1}
                className={cn(
                  'island radial-chip absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 text-[11px] leading-none whitespace-nowrap text-foreground/90 outline-none',
                  '[&_svg]:size-4 [&_svg]:shrink-0',
                  lit && 'font-semibold text-foreground ring-2 ring-primary motion-safe:scale-110',
                  armed && 'bg-primary text-primary-foreground',
                  !s.enabled && 'text-foreground/40 [&_svg]:opacity-50',
                )}
                style={{ left: x, top: y, minWidth: 52 }}
                onPointerEnter={() => radial.highlight(i)}
                onClick={() => {
                  if (s.enabled) radial.activate(s.id);
                }}
              >
                {ICON[s.id]}
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
    {scrub ? <ScrubPanel view={view} valueRef={valueRef} /> : null}
    </>
  );
}

function ScrubPanel({ view, valueRef }: { view: RadialView; valueRef: React.RefObject<HTMLSpanElement | null> }) {
  const app = useApp();
  const radial = app.hands.radial;
  const scrub = view.scrub!;
  const latched = view.phase === 'scrub-latched';
  return (
    <div
      data-testid="radial-scrub"
      data-kind={scrub.id}
      inert={!latched}
      className={cn(
        'island fixed z-40 flex -translate-x-1/2 items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3 text-sm text-foreground',
        latched ? 'pointer-events-auto' : 'pointer-events-none',
      )}
      style={{ left: view.centre.x, top: view.centre.y - 18 }}
    >
      <span ref={valueRef} data-testid="radial-scrub-value" data-hand-static className="tabular min-w-24 font-medium" aria-live="polite" />
      {latched ? (
        <>
          <span className="text-xs text-muted-foreground">drag to adjust</span>
          <button
            type="button"
            data-testid="radial-scrub-cancel"
            className="rounded-full px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => radial.close(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="radial-scrub-done"
            className="rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
            onClick={() => radial.commit()}
          >
            Done
          </button>
        </>
      ) : null}
    </div>
  );
}
