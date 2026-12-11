// Quick-start tutorial (first tab of the help sheet). Lazy-loaded with the sheet.
import { Hand } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { MOD } from '../app/actions';
import { HAND_EDGES } from '../tracking/landmarks';
import { localPose, type SyntheticPose } from '../tracking/synthetic';
import { useApp } from './context';

/**
 * A hand drawn as the tracker sees it: the 21-landmark skeleton of the synthetic generator (the
 * same shapes the camera preview overlays), so the illustrations show exactly the poses the
 * recogniser expects. `s` = palm length in SVG units; (x, y) = wrist.
 */
function Skeleton({ pose, x, y, s, flip = false, className }: { pose: SyntheticPose; x: number; y: number; s: number; flip?: boolean; className?: string }) {
  const p = localPose(pose);
  const fx = flip ? -1 : 1;
  let d = '';
  for (const [a, b] of HAND_EDGES) {
    const pa = p[a]!;
    const pb = p[b]!;
    d += `M${(x + pa[0] * s * fx).toFixed(1)} ${(y + pa[1] * s).toFixed(1)}L${(x + pb[0] * s * fx).toFixed(1)} ${(y + pb[1] * s).toFixed(1)}`;
  }
  return (
    <g className={className}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x + p[4]![0] * s * fx} cy={y + p[4]![1] * s} r={1.9} fill="currentColor" />
      <circle cx={x + p[8]![0] * s * fx} cy={y + p[8]![1] * s} r={1.9} fill="currentColor" />
    </g>
  );
}

const IMG = 'fill-muted stroke-foreground/35';

function Art({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 112 72" className="tut-art h-[72px] w-28 shrink-0 rounded-md bg-background/60 text-foreground/85" aria-hidden focusable="false">
      {children}
    </svg>
  );
}

const CARDS: { id: string; title: string; body: ReactNode; art: ReactNode }[] = [
  {
    id: 'add-images',
    title: 'Add images',
    body: (
      <>
        Drop files anywhere, paste with <Kbd>{MOD}</Kbd>
        <Kbd>V</Kbd>, or use the + button.
      </>
    ),
    art: (
      <Art>
        <rect x={18} y={26} width={34} height={26} rx={2} className={IMG} />
        <rect x={60} y={20} width={30} height={32} rx={2} className={`${IMG} tut-drop`} />
      </Art>
    ),
  },
  {
    id: 'camera',
    title: 'Turn on the camera',
    body: (
      <>
        Press <Kbd>C</Kbd>. Tracking runs on this device; video never leaves it.
      </>
    ),
    art: (
      <Art>
        <rect x={28} y={6} width={56} height={60} rx={4} fill="none" className="stroke-foreground/30" strokeDasharray="3 3" />
        <circle cx={78} cy={12} r={2} className="tut-blink fill-success" />
        <Skeleton pose="open" x={53} y={70} s={20} className="tut-rise" />
      </Art>
    ),
  },
  {
    id: 'cursor',
    title: 'Move the cursor',
    body: 'Hold up an open hand, palm to the camera. The ring follows; nothing changes until you pinch.',
    art: (
      <Art>
        <g className="tut-sway">
          <Skeleton pose="open" x={52} y={72} s={20} />
          <circle cx={61} cy={49} r={9} fill="none" strokeWidth={2.5} className="stroke-background/80" />
          <circle cx={61} cy={49} r={9} fill="none" strokeWidth={2} className="stroke-primary" />
          <circle cx={61} cy={49} r={1.8} className="fill-primary" />
        </g>
      </Art>
    ),
  },
  {
    id: 'pinch',
    title: 'Pinch to move or pan',
    body: 'Touch thumb and index tips on an image to drag it, or on empty space to pan. Open to drop.',
    art: (
      <Art>
        <rect x={24} y={30} width={34} height={24} rx={2} className={`${IMG} tut-carry`} />
        <g className="tut-carry">
          <Skeleton pose="open" x={30} y={72} s={20} className="tut-open" />
          <Skeleton pose="pinch" x={30} y={72} s={20} className="tut-pinched text-primary" />
        </g>
      </Art>
    ),
  },
  {
    id: 'buttons',
    title: 'Use the buttons',
    body: 'Point at any button and pinch to press it; overshoot the screen edge to reach the bars. Menus, lists and sliders work too.',
    art: (
      <Art>
        <rect x={18} y={8} width={76} height={20} rx={6} className="fill-muted stroke-foreground/35" />
        <rect x={26} y={12} width={14} height={12} rx={2} className="fill-foreground/20" />
        <rect x={49} y={12} width={14} height={12} rx={2} className="fill-foreground/20" />
        <rect x={72} y={12} width={14} height={12} rx={2} className="fill-foreground/20" />
        <rect x={46} y={9.5} width={20} height={17} rx={4} fill="none" strokeWidth={1.75} className="tut-press stroke-primary" />
        <Skeleton pose="open" x={46} y={54} s={17} className="tut-open" />
        <Skeleton pose="pinch" x={46} y={54} s={17} className="tut-pinched text-primary" />
      </Art>
    ),
  },
  {
    id: 'radial',
    title: 'Hold for the menu',
    body: 'Pinch and hold still until a ring of actions opens at your hand. Move onto one, rest until it fills, then let go.',
    art: (
      <Art>
        <g className="tut-menu">
          <circle cx={62} cy={28} r={20} fill="none" strokeWidth={10} className="stroke-foreground/15" />
          {[60, 120, 180, 240, 300].map((a) => (
            <circle key={a} cx={62 + 20 * Math.sin((a * Math.PI) / 180)} cy={28 - 20 * Math.cos((a * Math.PI) / 180)} r={2.6} className="fill-foreground/45" />
          ))}
          <circle cx={62} cy={8} r={5.5} className="tut-pick fill-primary" />
        </g>
        <g className="tut-reach text-primary">
          <Skeleton pose="pinch" x={52} y={48} s={16} />
        </g>
      </Art>
    ),
  },
  {
    id: 'two-hands',
    title: 'Two hands: zoom, scale, rotate',
    body: 'Pinch with both hands: pull apart to zoom, or on an image to scale and twist it.',
    art: (
      <Art>
        <rect x={38} y={16} width={36} height={26} rx={2} className={`${IMG} tut-grow`} />
        <g className="tut-left text-primary">
          <Skeleton pose="pinch" x={30} y={72} s={17} flip />
        </g>
        <g className="tut-right text-primary">
          <Skeleton pose="pinch" x={82} y={72} s={17} />
        </g>
      </Art>
    ),
  },
  {
    id: 'poses',
    title: 'Hold a pose',
    body: 'Hold still until the ring fills: victory fits all, thumbs-up undoes, a fist grabs the board.',
    art: (
      <Art>
        <Skeleton pose="victory" x={46} y={72} s={20} />
        <circle cx={86} cy={28} r={12} fill="none" strokeWidth={3} className="stroke-primary/35" />
        {/* Rotated about its own centre: `.tut-art *` sets transform-box: fill-box, origin: center. */}
        <circle cx={86} cy={28} r={12} fill="none" strokeWidth={3} strokeLinecap="round" pathLength={100} strokeDasharray="100" className="tut-ring stroke-primary" transform="rotate(-90)" />
      </Art>
    ),
  },
  {
    id: 'snapping',
    title: 'Snapping',
    body: (
      <>
        Images snap to edges, centres and equal gaps. Hold <Kbd>{MOD}</Kbd> to place freely; <Kbd>⇧</Kbd>
        <Kbd>S</Kbd> turns it off.
      </>
    ),
    art: (
      <Art>
        <rect x={14} y={12} width={38} height={24} rx={2} className={IMG} />
        <rect x={14} y={44} width={28} height={20} rx={2} className={`${IMG} tut-snap`} />
        <line x1={14.5} y1={4} x2={14.5} y2={68} strokeWidth={1.5} className="tut-guide stroke-guide" />
      </Art>
    ),
  },
];

/** Quick-start cards with looping illustrations (the Tutorial tab of the help sheet). */
export function Tutorial() {
  return (
    <ol data-testid="tutorial" className="grid gap-x-6 gap-y-3.5 pb-1 md:grid-cols-2">
      {CARDS.map((c, i) => (
        <li key={c.id} data-testid="tutorial-card" data-card={c.id} className="flex items-center gap-3.5">
          {c.art}
          <div className="min-w-0">
            <h3 className="text-sm font-medium">
              <span className="tabular mr-1.5 text-muted-foreground">{i + 1}</span>
              {c.title}
            </h3>
            <p className="mt-0.5 text-sm leading-relaxed text-pretty text-muted-foreground">{c.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Launches the interactive gesture tour (closes the sheet; the tour returns focus to its opener). */
export function StartTourButton() {
  const app = useApp();
  return (
    <Button data-testid="tutorial-start-tour" size="sm" onClick={() => app.uiEvents.emit('start-tutorial', undefined)}>
      <Hand /> Start the interactive tour
    </Button>
  );
}
