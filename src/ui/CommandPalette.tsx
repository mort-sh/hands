import { LayoutGrid } from 'lucide-react';
import { useEffect } from 'react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ACTIONS, type ActionGroup } from '../app/actions';
import { useApp, useStore } from './context';
import { Keys } from './Keys';

const GROUPS: ActionGroup[] = ['Board', 'Edit', 'Image', 'Layout', 'View', 'Hands', 'Help'];

const splitWords = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Ranks by how a person types a command: label prefix > word prefixes (every typed word starts a
 * word of the label) > keyword prefixes > substring > initials ("zs" → Zoom to selection).
 * Never matches scattered letters, which made "arra" find "Export whole boARd As png".
 */
function paletteFilter(value: string, search: string, keywords?: string[]): number {
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  const label = value.toLowerCase();
  if (label.startsWith(q)) return 1;
  const words = splitWords(label);
  const tokens = splitWords(q);
  if (tokens.length && tokens.every((t) => words.some((w) => w.startsWith(t)))) return 0.9;
  const kw = keywords?.flatMap(splitWords) ?? [];
  if (tokens.length && tokens.every((t) => words.some((w) => w.startsWith(t)) || kw.some((w) => w.startsWith(t)))) return 0.7;
  if (label.includes(q)) return 0.5;
  if (q.length >= 2 && !q.includes(' ') && words.map((w) => w[0]).join('').startsWith(q)) return 0.4;
  return 0;
}

/** ⌘K command palette: every action plus board switching. Lazy-loaded. */
export default function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const app = useApp();
  const chrome = useStore(app.chrome);
  useEffect(() => {
    if (open) void app.refreshBoards();
  }, [open, app]);
  const run = (fn: () => void) => {
    onOpenChange(false);
    // Let the dialog close (and return focus) before the action opens anything else.
    requestAnimationFrame(fn);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="command-palette" showCloseButton={false} className="top-[22%] translate-y-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Type to find an action or a board, then press Enter.</DialogDescription>
        <Command loop filter={paletteFilter} className="bg-transparent">
          <CommandInput data-testid="command-input" placeholder="Type a command or board name…" />
          <CommandList className="max-h-[min(24rem,60vh)]">
            <CommandEmpty>No matching command.</CommandEmpty>
            {GROUPS.map((g) => {
              const items = ACTIONS.filter((a) => a.group === g && !a.paletteHidden);
              if (!items.length) return null;
              return (
                <CommandGroup key={g} heading={g}>
                  {items.map((a) => (
                    <CommandItem
                      key={a.id}
                      value={a.label}
                      keywords={a.keywords ? [a.keywords, a.id] : [a.id]}
                      data-testid={`cmd-${a.id}`}
                      onSelect={() => run(() => a.run(app))}
                    >
                      <span>{a.label}</span>
                      {a.keys ? (
                        <CommandShortcut className="tracking-normal">
                          <Keys keys={a.keys} />
                        </CommandShortcut>
                      ) : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
            {chrome.boards.length > 1 ? (
              <CommandGroup heading="Switch board">
                {chrome.boards
                  .filter((b) => b.id !== chrome.boardId)
                  .map((b) => (
                    <CommandItem key={b.id} value={`Board: ${b.name}`} keywords={['switch', 'open']} onSelect={() => run(() => void app.switchBoard(b.id))}>
                      <LayoutGrid className="text-muted-foreground" />
                      <span className="truncate">{b.name}</span>
                      <CommandShortcut className="tabular">{b.itemCount}</CommandShortcut>
                    </CommandItem>
                  ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
