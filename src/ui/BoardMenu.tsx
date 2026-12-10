import {
  Check,
  ChevronDown,
  Command as CommandIcon,
  FileDown,
  FileUp,
  GraduationCap,
  Activity,
  ImageDown,
  Pencil,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { actionById, MOD } from '../app/actions';
import { useApp, useStore } from './context';
import { MenuKeys } from './Keys';

function relTime(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

/** Top-left island: current board name; menu with boards, files, exports and app-level tools. */
export function BoardMenu() {
  const app = useApp();
  const chrome = useStore(app.chrome);
  const ui = useStore(app.editor.ui);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [name, setName] = useState('');
  const run = (id: string) => actionById(id).run(app);
  const openRename = () => {
    setName(chrome.boardName);
    setRenaming(true);
  };

  const submitRename = (e: FormEvent) => {
    e.preventDefault();
    void app.renameBoard(name);
    setRenaming(false);
  };
  const deleting = chrome.boards.find((b) => b.id === confirmDelete);

  return (
    <>
      <DropdownMenu onOpenChange={(o) => o && void app.refreshBoards()}>
        <DropdownMenuTrigger
          data-testid="board-menu"
          className="island pointer-events-auto flex h-9 max-w-[min(18rem,46vw)] items-center gap-2 px-3 text-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label={`Board: ${chrome.boardName}. Open board menu`}
        >
          <span className="size-2 shrink-0 rounded-[3px] bg-primary/80" aria-hidden />
          <span data-testid="board-name" className="truncate font-medium">
            {chrome.boardName}
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={8} className="w-72">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Boards</DropdownMenuLabel>
          <DropdownMenuGroup className="max-h-64 overflow-y-auto">
            {chrome.boards.map((b) => (
              <DropdownMenuItem
                key={b.id}
                data-testid="menu-board-item"
                data-board-id={b.id}
                onSelect={() => void app.switchBoard(b.id)}
                className="gap-2"
              >
                <Check className={b.id === chrome.boardId ? 'opacity-100' : 'opacity-0'} aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{b.name}</span>
                  <span className="tabular text-xs text-muted-foreground">
                    {b.id === chrome.boardId ? ui.itemCount : b.itemCount} images · {relTime(b.updatedAt)}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuItem data-testid="menu-board-new" onSelect={() => run('new-board')}>
            <Plus /> New board
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-board-rename" onSelect={openRename}>
            <Pencil /> Rename…
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid="menu-board-delete"
            variant="destructive"
            onSelect={() => setConfirmDelete(chrome.boardId)}
          >
            <Trash2 /> Delete board…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="menu-board-export" onSelect={() => run('export-board')}>
            <FileDown /> Export board file…<MenuKeys>{MOD}⇧E</MenuKeys>
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-board-import" onSelect={() => run('import-board')}>
            <FileUp /> Import board file…<MenuKeys>{MOD}⇧O</MenuKeys>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-testid="menu-export-png">
              <ImageDown /> Export PNG
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem data-testid="menu-export-png-view" onSelect={() => run('export-png-view')}>
                Current view<MenuKeys>{MOD}E</MenuKeys>
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="menu-export-png-selection"
                disabled={!ui.selection.length}
                onSelect={() => run('export-png-selection')}
              >
                Selection
              </DropdownMenuItem>
              <DropdownMenuItem data-testid="menu-export-png-board" disabled={!ui.itemCount} onSelect={() => run('export-png-board')}>
                Whole board
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="menu-settings" onSelect={() => run('settings')}>
            <Settings2 /> Hand & gesture settings…<MenuKeys>{MOD},</MenuKeys>
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-tutorial" onSelect={() => run('tutorial')}>
            <GraduationCap /> Interactive gesture tour
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-palette" onSelect={() => run('palette')}>
            <CommandIcon /> Command palette<MenuKeys>{MOD}K</MenuKeys>
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-hud" onSelect={() => run('hud')}>
            <Activity /> {chrome.hud ? 'Hide' : 'Show'} performance HUD<MenuKeys>`</MenuKeys>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent data-testid="rename-dialog" className="sm:max-w-sm">
          <form onSubmit={submitRename} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Rename board</DialogTitle>
              <DialogDescription className="sr-only">Enter a new name for this board.</DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              data-testid="rename-input"
              aria-label="Board name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
              <Button data-testid="rename-submit" type="submit" disabled={!name.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent data-testid="delete-board-dialog" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete “{deleting?.name ?? chrome.boardName}”?</DialogTitle>
            <DialogDescription>
              The board and its layout are removed from this browser. Export it first if you might want it back.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
              Keep it
            </Button>
            <Button
              data-testid="delete-board-confirm"
              variant="destructive"
              onClick={() => {
                const id = confirmDelete;
                setConfirmDelete(null);
                if (id) void app.deleteBoard(id);
              }}
            >
              Delete board
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
