import { Children, type ReactNode } from 'react';
import { DropdownMenuShortcut } from '@/components/ui/dropdown-menu';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';

/** Single punctuation keys (` , [ ] …) are tiny in the UI font: they get a monospace glyph. */
const PUNCTUATION = /^[`,.;'[\]\\/=-]$/;

/** The backtick is a speck in every font at keycap size, so it is drawn as a stroke. */
function Grave() {
  return (
    <>
      {/* A grave accent: a tapered wedge, heavy at the top-left, filling most of the keycap. */}
      <svg viewBox="0 0 12 12" className="size-3.5" aria-hidden="true">
        <path d="M2.4 2.6a1.5 1.5 0 0 1 2.5-1.3l4.6 6.1a.9.9 0 0 1-1.3 1.2L3 4.1a1.6 1.6 0 0 1-.6-1.5Z" fill="currentColor" />
      </svg>
      <span className="sr-only">`</span>
    </>
  );
}

/** Keycaps for a shortcut, e.g. ['⌘', '⇧', 'E'] or ['`']. */
export function Keys({ keys, className }: { keys: readonly string[]; className?: string }) {
  return (
    <KbdGroup className={className}>
      {keys.map((k, i) => (
        <Kbd
          key={`${k}-${i}`}
          className={cn(
            // keycaps stay visible on a highlighted palette row (same fill as `bg-muted`)
            'in-data-[slot=command-item]:bg-background/60',
            PUNCTUATION.test(k) && 'font-mono text-[13px] leading-none',
          )}
        >
          {k === '`' ? <Grave /> : k}
        </Kbd>
      ))}
    </KbdGroup>
  );
}

const MODIFIERS = ['⌘', '⇧', '⌥', '⌃', 'Ctrl'];

/** Splits a shortcut label such as "⌘⇧E", "Ctrl⇧O" or "⇧F10" into keys. */
export function splitKeys(label: string): string[] {
  const out: string[] = [];
  let rest = label;
  for (;;) {
    const m = MODIFIERS.find((p) => rest.startsWith(p) && rest.length > p.length);
    if (!m) break;
    out.push(m);
    rest = rest.slice(m.length);
  }
  if (rest) out.push(rest);
  return out;
}

/** Right-aligned keycaps for a menu item; children are the shortcut label (e.g. `{MOD}⇧E`). */
export function MenuKeys({ children }: { children: ReactNode }) {
  const label = Children.toArray(children).join('');
  return (
    <DropdownMenuShortcut className="tracking-normal">
      <Keys keys={splitKeys(label)} />
    </DropdownMenuShortcut>
  );
}
