// Lazy-loaded dialogs: "add by URL" and the shortcuts & gestures sheet.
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
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Keys } from './Keys';
import { ScrollFade } from './ScrollFade';
import { Label } from '@/components/ui/label';
import { ACTIONS, type ActionGroup, actionById, MOD } from '../app/actions';
import { ACTION_POSES, type ActionPose } from '../tracking/tuning';
import { useApp } from './context';
import { StartTourButton, Tutorial } from './Tutorial';

export function UrlDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const app = useApp();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    const res = await app.ingest.addUrl(url);
    setBusy(false);
    if (res.ids.length) {
      setUrl('');
      onOpenChange(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="url-dialog" className="sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Add image from a URL</DialogTitle>
            <DialogDescription>Paste a direct link to an image. Some sites block copying; if so, save the file and drop it.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="url-input">Image URL</Label>
            <Input
              id="url-input"
              data-testid="url-input"
              type="url"
              inputMode="url"
              placeholder="https://example.com/photo.jpg"
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button data-testid="url-submit" type="submit" disabled={busy || !url.trim()}>
              {busy ? 'Adding…' : 'Add image'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const PINCH_GESTURES: { name: string; how: string }[] = [
  { name: 'Move the cursor', how: 'Hold up an open hand; the ring cursor follows it. Nothing changes until you pinch.' },
  { name: 'Grab & move', how: 'Pinch thumb + index on an image and drag; open your fingers to drop.' },
  { name: 'Pan', how: 'Pinch on empty space and drag.' },
  { name: 'Select', how: 'Quick pinch on an image. A quick pinch on empty space clears the selection.' },
  { name: 'Zoom, one hand', how: 'Pinch thumb + middle finger, move up to zoom in, down to zoom out.' },
  { name: 'Zoom, two hands', how: 'Pinch with both hands on empty space and pull apart or together.' },
  { name: 'Scale & rotate', how: 'Pinch both hands on an image (or with a selection) and stretch or twist.' },
  { name: 'Pinch a button', how: 'Point at any button, tab or menu item and pinch to press it.' },
  { name: 'Pinch-drag a slider or list', how: 'Pinch on it and move to drag / scroll it.' },
  { name: 'Pinch and hold still', how: 'Half a second opens the radial menu at your hand. Move onto an action, rest until it fills, let go.' },
  { name: 'Double pinch', how: 'Two quick pinches: zoom to image / fit all on empty space.' },
  { name: 'Drag to the screen edge', how: 'While moving an image or drawing a selection box: scroll the board.' },
  { name: 'Drop on the toolbar', how: 'While dragging, the toolbar turns into targets. Rest on one, then let go to delete, duplicate, send back.' },
];

const MOUSE_GESTURES: { name: string; how: string }[] = [
  { name: 'Hold right button', how: 'radial menu' },
  { name: 'Long-press (touch)', how: 'radial menu' },
  { name: 'Double-click empty space', how: 'fit all' },
];

const POSE_NAME: Record<ActionPose, string> = {
  fist: 'Fist',
  point: 'Point (index out)',
  victory: 'Victory (index + middle)',
  thumbsUp: 'Thumbs up',
  rock: 'Rock (index + little finger)',
};

function poseActionLabel(a: string): string {
  if (a === 'grab-pan') return 'grab and pan while held';
  return actionById(a).label.toLowerCase();
}

export type HelpTab = 'tutorial' | 'reference';

const HELP_TEXT: Record<HelpTab, { title: string; description: string; region: string }> = {
  tutorial: { title: 'Tutorial', description: 'Nine steps from an empty board to working with your hands.', region: 'Tutorial' },
  reference: {
    title: 'Shortcuts & gestures',
    description: `Mouse: drag empty space to select, Space-drag or middle/right-drag to pan, wheel or pinch to zoom, right-click for more. Hold ${MOD} while dragging to place without snapping.`,
    region: 'Shortcuts and gestures',
  },
};

export function HelpSheet({
  open,
  onOpenChange,
  tab,
  onTabChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tab: HelpTab;
  onTabChange: (t: HelpTab) => void;
}) {
  const app = useApp();
  const groups: ActionGroup[] = ['Board', 'Edit', 'Image', 'Layout', 'View', 'Hands'];
  const poses = ACTION_POSES.filter((p) => app.hands.tuning.poseActions[p] !== 'none');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="help-sheet" className="flex max-h-[85vh] flex-col gap-4 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{HELP_TEXT[tab].title}</DialogTitle>
          <DialogDescription>{HELP_TEXT[tab].description}</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => onTabChange(v as HelpTab)} className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList className="w-full sm:w-fit">
              <TabsTrigger value="tutorial" data-testid="help-tab-tutorial">
                Tutorial
              </TabsTrigger>
              <TabsTrigger value="reference" data-testid="help-tab-reference">
                Gestures & shortcuts
              </TabsTrigger>
            </TabsList>
            {tab === 'tutorial' ? <StartTourButton /> : null}
          </div>
          {/* Scrolls (with a fade at the clipped edge) when the viewport is too short. */}
          <ScrollFade label={HELP_TEXT[tab].region} className="-mx-4 mt-2 px-4">
            <TabsContent value="tutorial">
              <Tutorial />
            </TabsContent>
            <TabsContent value="reference">
              <div className="grid gap-8 pb-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
                <section aria-labelledby="help-gestures" className="flex flex-col gap-5">
                  <div>
                    <h3 id="help-gestures" className="mb-2 text-sm font-medium">
                      Hand gestures
                    </h3>
                    <dl className="flex flex-col gap-2 text-sm">
                      {PINCH_GESTURES.map((g) => (
                        <div key={g.name}>
                          <dt className="font-medium">{g.name}</dt>
                          <dd className="text-muted-foreground">{g.how}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-medium">Poses — hold still until the ring fills</h3>
                    <dl className="flex flex-col gap-1.5 text-sm">
                      {poses.map((p) => (
                        <div key={p} className="flex justify-between gap-4">
                          <dt>{POSE_NAME[p]}</dt>
                          <dd className="text-right text-muted-foreground">{poseActionLabel(app.hands.tuning.poseActions[p])}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-2 text-xs text-muted-foreground">Remap poses in Hand & gesture settings.</p>
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-medium">Mouse & touch</h3>
                    <dl className="flex flex-col gap-1.5 text-sm">
                      {MOUSE_GESTURES.map((g) => (
                        <div key={g.name} className="flex justify-between gap-4">
                          <dt>{g.name}</dt>
                          <dd className="text-right text-muted-foreground">{g.how}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </section>
                <section aria-label="Keyboard shortcuts" className="gap-8 lg:columns-2">
                  {groups.map((g) => {
                    const list = ACTIONS.filter((a) => a.group === g && a.keys);
                    if (!list.length) return null;
                    return (
                      <div key={g} className="mb-4 break-inside-avoid">
                        <h4 className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">{g}</h4>
                        <ul className="flex flex-col gap-1 text-sm">
                          {list.map((a) => (
                            <li key={a.id} className="flex items-center justify-between gap-4">
                              <span>{a.label}</span>
                              <Keys keys={a.keys!} />
                            </li>
                          ))}
                          {g === 'Layout' ? (
                            <li className="flex items-center justify-between gap-4">
                              <span>Place freely (hold while dragging)</span>
                              <Keys keys={[MOD]} />
                            </li>
                          ) : null}
                        </ul>
                      </div>
                    );
                  })}
                </section>
              </div>
            </TabsContent>
          </ScrollFade>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
