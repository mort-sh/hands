import { ListChecks } from 'lucide-react';
import { useApp, useStore } from './context';

/** Select mode (§12.6): what pinches do now, and a way out. Sits under the selection bar. */
export function SelectModeChip() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  if (!ui.selectMode) return null;
  return (
    <div
      data-testid="select-mode"
      role="status"
      className="island pointer-events-auto absolute top-[72px] left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full py-1 pr-1 pl-3 text-sm text-foreground motion-safe:animate-in motion-safe:fade-in-0"
    >
      <ListChecks className="size-4 text-primary" aria-hidden />
      <span>
        <span className="font-medium">Selecting</span>
        <span className="text-muted-foreground"> — pinch images to add or remove; pinch empty space to finish</span>
      </span>
      <span className="tabular text-xs text-muted-foreground">{ui.selection.length} selected</span>
      <button
        type="button"
        data-testid="select-mode-done"
        className="rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
        onClick={() => app.editor.setSelectMode(false)}
      >
        Done
      </button>
    </div>
  );
}
