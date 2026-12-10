import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { useApp } from './context';

export function CameraConsentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const app = useApp();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="camera-consent" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Control the board with your hands</DialogTitle>
          <DialogDescription className="leading-relaxed">
            Your camera feeds an on-device hand tracker. Pinch to grab, pinch empty space to pan, use two hands to zoom and
            rotate.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 rounded-lg bg-muted/50 p-3 text-sm leading-relaxed">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          <p>
            Video never leaves this device — it isn’t recorded, uploaded or stored. You can stop the camera at any time by pressing{' '}
            <Kbd>C</Kbd> or with the camera button in the toolbar.
          </p>
        </div>
        <DialogFooter>
          <Button data-testid="camera-consent-cancel" variant="ghost" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button
            data-testid="camera-consent-accept"
            autoFocus
            onClick={() => {
              onOpenChange(false);
              void app.enableCamera();
            }}
          >
            Turn on camera
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
