import {
  AlignHorizontalJustifyCenter,
  BringToFront,
  ClipboardPaste,
  Contrast,
  Copy,
  Crop,
  CaretsToAxisDashedVertical,
  CaretsToAxisDashedHorizontal,
  ImageDown,
  ImagePlus,
  LayoutGrid,
  Lock,
  LockOpen,
  Maximize,
  SendToBack,
  SquareDashedMousePointer,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { actionById, MOD } from '../app/actions';
import { useApp, useStore } from './context';
import { MenuKeys } from './Keys';
import { returnFocus } from './focusReturn';

/**
 * Right-click / Shift+F10 menu on the board, positioned at the pointer. Contents follow the target:
 * an item (which becomes the selection) or empty canvas.
 */
export function BoardContextMenu() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [onItem, setOnItem] = useState(false);

  useEffect(
    () =>
      app.uiEvents.on('context-menu', ({ x, y, itemId }) => {
        const ed = app.editor;
        if (itemId && !ed.board.isSelected(itemId)) ed.select([itemId]);
        setOnItem(!!itemId || ed.board.selection.length > 0);
        setAt({ x, y });
      }),
    [app],
  );

  const run = (id: string) => actionById(id).run(app);
  const n = ui.selection.length;
  const single = n === 1;

  return (
    <DropdownMenu open={!!at} onOpenChange={(o) => !o && setAt(null)}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent data-testid="context-menu" align="start" side="bottom" sideOffset={2} className="w-60" onCloseAutoFocus={returnFocus}>
        {onItem && n ? (
          <>
            <DropdownMenuItem data-testid="ctx-duplicate" onSelect={() => run('duplicate')}>
              <Copy /> Duplicate<MenuKeys>{MOD}D</MenuKeys>
            </DropdownMenuItem>
            {single ? (
              <DropdownMenuItem data-testid="ctx-crop" disabled={ui.selectionLocked} onSelect={() => run('crop')}>
                <Crop /> Crop<MenuKeys>⇧C</MenuKeys>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem data-testid="ctx-flip-h" onSelect={() => run('flip-h')}>
              <CaretsToAxisDashedVertical /> Flip horizontal<MenuKeys>H</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-flip-v" onSelect={() => run('flip-v')}>
              <CaretsToAxisDashedHorizontal /> Flip vertical<MenuKeys>V</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-grayscale" onSelect={() => run('grayscale')}>
              <Contrast /> {ui.selectionGrayscale ? 'Show colour' : 'Grayscale'}
              <MenuKeys>G</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger data-testid="ctx-opacity">Opacity</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {[100, 75, 50, 25].map((v) => (
                  <DropdownMenuItem key={v} data-testid={`ctx-opacity-${v}`} onSelect={() => run(`opacity-${v}`)}>
                    {v}%
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="ctx-front" onSelect={() => run('front')}>
              <BringToFront /> Bring to front<MenuKeys>⇧]</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-back" onSelect={() => run('back')}>
              <SendToBack /> Send to back<MenuKeys>⇧[</MenuKeys>
            </DropdownMenuItem>
            {n > 1 ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-testid="ctx-arrange">
                  <AlignHorizontalJustifyCenter /> Align & arrange
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-56">
                  <DropdownMenuItem onSelect={() => run('arrange')}>
                    Arrange (pack tightly)<MenuKeys>⇧A</MenuKeys>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => run('align-left')}>Align left</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run('align-hcenter')}>Align centres</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run('align-right')}>Align right</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run('align-top')}>Align top</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run('align-vcenter')}>Align middles</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run('align-bottom')}>Align bottom</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={n < 3} onSelect={() => run('distribute-h')}>
                    Distribute horizontally
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={n < 3} onSelect={() => run('distribute-v')}>
                    Distribute vertically
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => run('match-height')}>Match heights</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run('match-width')}>Match widths</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : null}
            <DropdownMenuItem data-testid="ctx-lock" onSelect={() => run('lock')}>
              {ui.selectionLocked ? <LockOpen /> : <Lock />} {ui.selectionLocked ? 'Unlock' : 'Lock'}
              <MenuKeys>L</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-zoom-selection" onSelect={() => run('zoom-selection')}>
              <Maximize /> Zoom to selection<MenuKeys>⇧F</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-export-selection" onSelect={() => run('export-png-selection')}>
              <ImageDown /> Export as PNG
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="ctx-delete" variant="destructive" disabled={ui.selectionLocked} onSelect={() => run('delete')}>
              <Trash2 /> Delete<MenuKeys>⌫</MenuKeys>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem data-testid="ctx-paste" onSelect={() => run('paste')}>
              <ClipboardPaste /> Paste<MenuKeys>{MOD}V</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-add" onSelect={() => run('add-files')}>
              <ImagePlus /> Add images…<MenuKeys>{MOD}O</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="ctx-select-all" disabled={!ui.itemCount} onSelect={() => run('select-all')}>
              <SquareDashedMousePointer /> Select all<MenuKeys>{MOD}A</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-arrange-all" disabled={ui.itemCount < 2} onSelect={() => run('arrange')}>
              <LayoutGrid /> Arrange all<MenuKeys>⇧A</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-fit" onSelect={() => run('fit')}>
              <Maximize /> Fit all<MenuKeys>F</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="ctx-export-view" onSelect={() => run('export-png-view')}>
              <ImageDown /> Export view as PNG<MenuKeys>{MOD}E</MenuKeys>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
