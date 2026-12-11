import { RotateCcw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { actionById, MOD } from '../app/actions';
import type { CameraQuality } from '../tracking/cameraTracker';
import {
  ACTION_POSES,
  type ActionPose,
  cloneTuning,
  DEFAULT_TUNING,
  type DeepPartial,
  type DominantHand,
  POSE_ACTIONS,
  type PoseAction,
  type Tuning,
} from '../tracking/tuning';
import type { TrackerState } from '../tracking/hands';
import { useApp, useStore } from './context';
import { ScrollFade } from './ScrollFade';
import { PinchMeter } from './PinchMeter';

type SettingsTab = 'gestures' | 'tracking' | 'camera' | 'display';

/** The dialog title says which settings are on screen. */
const TAB_TEXT: Record<SettingsTab, { title: string; description: string }> = {
  gestures: { title: 'Gesture settings', description: 'What held poses do, and how long to hold them.' },
  tracking: { title: 'Tracking settings', description: 'Pinch sensitivity, smoothing and how your hand maps to the screen.' },
  camera: { title: 'Camera settings', description: 'Which camera to use, its quality and the preview.' },
  display: { title: 'Display settings', description: 'Snapping, performance readout and motion.' },
};

const POSE_TEXT: Record<ActionPose, { name: string; how: string }> = {
  fist: { name: 'Fist', how: 'All fingers curled' },
  point: { name: 'Point', how: 'Index finger out, others curled' },
  victory: { name: 'Victory', how: 'Index and middle fingers out' },
  thumbsUp: { name: 'Thumbs up', how: 'Fist with the thumb pointing up' },
  rock: { name: 'Rock', how: 'Index and little finger out' },
};

function actionLabel(a: PoseAction): string {
  if (a === 'none') return 'Nothing';
  if (a === 'grab-pan') return 'Grab and pan (while held)';
  return actionById(a).label;
}

/** Why the camera switch is in its current state, in the user's terms. */
function cameraHint(tracker: TrackerState, simulate: boolean): string {
  if (simulate) return 'Off while “Simulate hand with mouse” drives the hands (Tracking tab).';
  if (tracker.source === 'synthetic') return 'Off: synthetic test input drives the hands in this session.';
  if (tracker.status === 'error') return 'The camera could not start — see the status pill at the top right for why and to retry.';
  if (tracker.paused && tracker.cameraOn) return 'On, but gestures are paused (P or rock pose to resume).';
  return tracker.cameraOn ? 'Tracks your hands with the webcam. Shortcut C.' : 'Off — turn on to control the board with your hands. Shortcut C.';
}

/** Quiet sub-heading for the fine-tuning rows at the end of a tab. */
function Section({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="pt-6 pb-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </div>
  );
}

const DWELL_CHOICES = [0, 600, 900, 1200, 1800];

function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-center gap-x-6 gap-y-1.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)]">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </Label>
        {hint ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="flex min-w-0 items-center justify-start sm:justify-end">{children}</div>
    </div>
  );
}

function SliderRow(props: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <Row label={props.label} hint={props.hint} htmlFor={props.id}>
      <div className="flex w-full items-center gap-3">
        <Slider
          id={props.id}
          data-testid={props.id}
          aria-label={props.label}
          min={props.min}
          max={props.max}
          step={props.step}
          value={[props.value]}
          onValueChange={(v) => props.onChange(v[0]!)}
        />
        <span className="tabular w-14 shrink-0 text-right text-xs text-muted-foreground">{props.format(props.value)}</span>
      </div>
    </Row>
  );
}

/** Hand & gesture settings: pose remapping, sensitivity, smoothing, mapping, camera, display. Lazy-loaded. */
export default function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const app = useApp();
  const cam = useStore(app.hands.camera.state);
  const tracker = useStore(app.hands.state);
  const chrome = useStore(app.chrome);
  const [t, setT] = useState<Tuning>(() => cloneTuning(app.hands.tuning));
  const [tab, setTab] = useState<SettingsTab>('gestures');
  const update = (patch: DeepPartial<Tuning>) => {
    app.hands.setTuning(patch);
    setT(cloneTuning(app.hands.tuning));
  };
  const reset = () => {
    // "Reset gestures & tracking" leaves the Display tab's snapping choice alone.
    app.hands.setTuning({ ...cloneTuning(DEFAULT_TUNING), snap: { ...app.hands.tuning.snap } });
    setT(cloneTuning(app.hands.tuning));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setT(cloneTuning(app.hands.tuning));
        onOpenChange(o);
      }}
    >
      <DialogContent data-testid="settings-dialog" className="top-[6vh] flex max-h-[88vh] translate-y-0 flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{TAB_TEXT[tab].title}</DialogTitle>
          <DialogDescription>{TAB_TEXT[tab].description} Changes apply immediately and are remembered in this browser.</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as SettingsTab)} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="gestures" data-testid="settings-tab-gestures">
              Gestures
            </TabsTrigger>
            <TabsTrigger value="tracking" data-testid="settings-tab-tracking">
              Tracking
            </TabsTrigger>
            <TabsTrigger value="camera" data-testid="settings-tab-camera">
              Camera
            </TabsTrigger>
            <TabsTrigger value="display" data-testid="settings-tab-display">
              Display
            </TabsTrigger>
          </TabsList>
          {/* Scrolls inside the dialog; the clipped edge fades so it reads as scrollable. */}
          <ScrollFade label={TAB_TEXT[tab].title} className="mt-2 flex-1 pr-1">
            <TabsContent value="gestures" className="divide-y divide-border">
              <p className="pb-3 text-sm leading-relaxed text-muted-foreground">
                Hold a pose still until the ring around your cursor fills. Pinch gestures (grab, pan, zoom) are fixed.
              </p>
              {ACTION_POSES.map((pose) => (
                <Row key={pose} label={POSE_TEXT[pose].name} hint={POSE_TEXT[pose].how} htmlFor={`pose-action-${pose}`}>
                  <Select value={t.poseActions[pose]} onValueChange={(v) => update({ poseActions: { [pose]: v as PoseAction } })}>
                    <SelectTrigger id={`pose-action-${pose}`} data-testid={`pose-action-${pose}`} className="w-full sm:w-60">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {POSE_ACTIONS.map((a) => (
                        <SelectItem key={a} value={a}>
                          {actionLabel(a)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>
              ))}
              <SliderRow
                id="setting-hold-ms"
                label="Hold to confirm"
                hint="How long a pose must be held before its action fires."
                value={t.poseHoldMs}
                min={250}
                max={1500}
                step={50}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ poseHoldMs: v })}
              />
              <SliderRow
                id="setting-grab-hold-ms"
                label="Grab delay"
                hint="Hold time before a grab-and-pan pose starts moving the board."
                value={t.grabHoldMs}
                min={0}
                max={800}
                step={25}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ grabHoldMs: v })}
              />
              <Row
                label="Keep dragging after a brief release"
                hint="If your fingers part for a moment mid-drag, pinching again near the same spot continues the same drag (one undo step)."
                htmlFor="setting-regrab"
              >
                <Switch id="setting-regrab" data-testid="setting-regrab" checked={t.regrab.enabled} onCheckedChange={(v) => update({ regrab: { enabled: v } })} />
              </Row>
              <SliderRow
                id="setting-regrab-ms"
                label="Brief release"
                hint="The longest gap that still continues the drag."
                value={t.regrab.windowMs}
                min={100}
                max={600}
                step={25}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ regrab: { windowMs: v } })}
              />
              <Row
                label="Radial menu"
                hint="Pinch and hold still for half a second to open a menu of actions at your hand."
                htmlFor="setting-radial"
              >
                <Switch id="setting-radial" data-testid="setting-radial" checked={t.radial.enabled} onCheckedChange={(v) => update({ radial: { enabled: v } })} />
              </Row>
              <SliderRow
                id="setting-radial-hold-ms"
                label="Menu hold"
                hint="How long to hold a still pinch before the radial menu opens."
                value={t.radial.holdMs}
                min={250}
                max={1200}
                step={50}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ radial: { holdMs: v } })}
              />
              <Row label="Rotate with" hint="How the menu's Rotate control follows your hand." htmlFor="setting-rotate-input">
                <Select value={t.radial.rotateInput} onValueChange={(v) => update({ radial: { rotateInput: v as 'twist' | 'dial' } })}>
                  <SelectTrigger id="setting-rotate-input" data-testid="setting-rotate-input" className="w-full sm:w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="twist">Twist your hand</SelectItem>
                    <SelectItem value="dial">Circle around the menu</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
              <Row label="Double pinch" hint="Two quick pinches zoom to the image under your hand, or fit everything on empty space." htmlFor="setting-double-pinch">
                <Switch
                  id="setting-double-pinch"
                  data-testid="setting-double-pinch"
                  checked={t.doublePinch.enabled}
                  onCheckedChange={(v) => update({ doublePinch: { enabled: v } })}
                />
              </Row>
              <Row label="Glide after panning" hint="The board keeps moving briefly when you let go of a fast hand pan." htmlFor="setting-kinetic">
                <Switch id="setting-kinetic" data-testid="setting-kinetic" checked={t.kinetic.enabled} onCheckedChange={(v) => update({ kinetic: { enabled: v } })} />
              </Row>
              <Row
                label="Scroll at the edges while dragging"
                hint="Dragging an image or a selection box to the screen edge moves the board."
                htmlFor="setting-autopan"
              >
                <Switch id="setting-autopan" data-testid="setting-autopan" checked={t.autoPan.enabled} onCheckedChange={(v) => update({ autoPan: { enabled: v } })} />
              </Row>
              <Row
                label="Drop on the toolbar to delete or duplicate"
                hint="While you drag an image, the toolbar turns into Delete, Duplicate and To back. Rest on one for a moment, then let go."
                htmlFor="setting-dock"
              >
                <Switch id="setting-dock" data-testid="setting-dock" checked={t.dock.enabled} onCheckedChange={(v) => update({ dock: { enabled: v } })} />
              </Row>
              <Section title="Fine-tuning" hint="Timings and distances for real hands. The defaults suit most people; change one at a time." />
              <SliderRow
                id="setting-hold-move"
                label="Menu hold steadiness"
                hint="How far a held pinch may wander and still open the menu. Raise it if your hand shakes; lower it if the menu opens mid-drag."
                value={t.radial.holdMovePx}
                min={4}
                max={32}
                step={2}
                format={(v) => `${v} px`}
                onChange={(v) => update({ radial: { holdMovePx: v } })}
              />
              <SliderRow
                id="setting-radial-arm-ms"
                label="Menu choice rest"
                hint="How long your hand rests on a menu slice before letting go runs it. Shorter is quicker; longer prevents accidental picks."
                value={t.radial.armMs}
                min={0}
                max={1000}
                step={50}
                format={(v) => (v ? `${v} ms` : 'Instant')}
                onChange={(v) => update({ radial: { armMs: v } })}
              />
              <SliderRow
                id="setting-regrab-radius"
                label="Re-pinch distance"
                hint="How close to where you let go a quick re-pinch must be to continue the same drag."
                value={t.regrab.radiusPx}
                min={16}
                max={160}
                step={8}
                format={(v) => `${v} px`}
                onChange={(v) => update({ regrab: { radiusPx: v } })}
              />
              <SliderRow
                id="setting-double-pinch-gap"
                label="Double pinch speed"
                hint="The longest pause between the two pinches of a double pinch."
                value={t.doublePinch.maxGapMs}
                min={150}
                max={800}
                step={25}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ doublePinch: { maxGapMs: v } })}
              />
              <SliderRow
                id="setting-kinetic-decay"
                label="Glide length"
                hint="How long the board keeps gliding after a fast pan."
                value={t.kinetic.decayMs}
                min={100}
                max={1200}
                step={25}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ kinetic: { decayMs: v } })}
              />
              <SliderRow
                id="setting-autopan-edge"
                label="Edge scroll zone"
                hint="How close to the screen edge a dragging hand starts scrolling the board."
                value={t.autoPan.edgePx}
                min={16}
                max={160}
                step={8}
                format={(v) => `${v} px`}
                onChange={(v) => update({ autoPan: { edgePx: v } })}
              />
              <SliderRow
                id="setting-dock-arm-ms"
                label="Drop target delay"
                hint="How long a drag rests on Delete, Duplicate or To back before letting go uses it."
                value={t.dock.armMs}
                min={0}
                max={1000}
                step={50}
                format={(v) => (v ? `${v} ms` : 'Instant')}
                onChange={(v) => update({ dock: { armMs: v } })}
              />
            </TabsContent>

            <TabsContent value="tracking" className="divide-y divide-border">
              <Row label="Dominant hand" hint="One-hand gestures only from this hand; the other can still join two-hand gestures." htmlFor="setting-dominant-hand">
                <Select value={t.dominantHand} onValueChange={(v) => update({ dominantHand: v as DominantHand })}>
                  <SelectTrigger id="setting-dominant-hand" data-testid="setting-dominant-hand" className="w-full sm:w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="either">Either hand</SelectItem>
                    <SelectItem value="Right">Right hand</SelectItem>
                    <SelectItem value="Left">Left hand</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
              <Row
                label="Use buttons with your hand"
                hint="Point at any button, menu or slider and pinch to press it. Overshoot the screen edge to reach the bars."
                htmlFor="setting-hand-ui"
              >
                <Switch id="setting-hand-ui" data-testid="setting-hand-ui" checked={t.handUi.enabled} onCheckedChange={(v) => update({ handUi: { enabled: v } })} />
              </Row>
              <SliderRow
                id="setting-magnet"
                label="Button magnet"
                hint="How far from a button the hand cursor still picks it. Larger is easier to hit; smaller suits dense menus."
                value={t.handUi.magnetPx}
                min={0}
                max={48}
                step={2}
                format={(v) => (v ? `${v} px` : 'Off')}
                onChange={(v) => update({ handUi: { magnetPx: v } })}
              />
              <SliderRow
                id="setting-click-slop"
                label="Click tolerance"
                hint="How far your hand may drift between pinching and letting go and still press the button."
                value={t.handUi.clickSlopPx}
                min={4}
                max={64}
                step={2}
                format={(v) => `${v} px`}
                onChange={(v) => update({ handUi: { clickSlopPx: v } })}
              />
              <Row
                label="Steady pinch"
                hint="Keeps the cursor where you aimed while your fingers close, so pinching does not nudge it off a button."
                htmlFor="setting-steady-pinch"
              >
                <Switch
                  id="setting-steady-pinch"
                  data-testid="setting-steady-pinch"
                  checked={t.handUi.steadyPinch}
                  onCheckedChange={(v) => update({ handUi: { steadyPinch: v } })}
                />
              </Row>
              <Row
                label="Dwell to click"
                hint="Hold an open hand still on a button to press it, without pinching. For when pinching is tiring or hard."
                htmlFor="setting-dwell"
              >
                <Select value={String(t.handUi.dwellMs)} onValueChange={(v) => update({ handUi: { dwellMs: Number(v) } })}>
                  <SelectTrigger id="setting-dwell" data-testid="setting-dwell" className="w-full sm:w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(DWELL_CHOICES.includes(t.handUi.dwellMs) ? DWELL_CHOICES : [...DWELL_CHOICES, t.handUi.dwellMs].sort((a, b) => a - b)).map((ms) => (
                      <SelectItem key={ms} value={String(ms)}>
                        {ms ? `${ms} ms` : 'Off'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
              <Row label="Cursor hints" hint="Short labels under the hand cursor: what a held pose will do, and the gesture that just started." htmlFor="setting-hints">
                <Switch id="setting-hints" data-testid="setting-hints" checked={t.handUi.hints} onCheckedChange={(v) => update({ handUi: { hints: v } })} />
              </Row>
              <SliderRow
                id="setting-pinch"
                label="Pinch sensitivity"
                hint="When a pinch starts. Lower needs the fingertips really touching; higher grabs with a small gap."
                value={t.pinch.enter}
                min={0.12}
                max={0.4}
                step={0.01}
                format={(v) => v.toFixed(2)}
                onChange={(v) => update({ pinch: { enter: v, exit: Math.round((v + 0.1) * 100) / 100 } })}
              />
              <SliderRow
                id="setting-pinch-release"
                label="Release tightness"
                hint="How far your fingertips must part from where they touched before the pinch lets go. Lower releases sooner."
                value={t.pinch.release}
                min={0.03}
                max={0.15}
                step={0.01}
                format={(v) => v.toFixed(2)}
                onChange={(v) => update({ pinch: { release: v } })}
              />
              <div className="py-2.5">
                <PinchMeter />
              </div>
              <SliderRow
                id="setting-smoothing"
                label="Steadiness"
                hint="Filtering at rest. Higher is steadier; lower follows tiny movements."
                value={Math.round((4.3 - t.smoothing.minCutoff) * 10) / 10}
                min={0.3}
                max={4}
                step={0.1}
                format={(v) => v.toFixed(1)}
                onChange={(v) => update({ smoothing: { minCutoff: Math.round((4.3 - v) * 10) / 10 } })}
              />
              <SliderRow
                id="setting-responsiveness"
                label="Responsiveness"
                hint="How quickly smoothing lets go when you move fast."
                value={t.smoothing.beta}
                min={0}
                max={0.08}
                step={0.002}
                format={(v) => `${Math.round(v * 1000)}`}
                onChange={(v) => update({ smoothing: { beta: v } })}
              />
              <SliderRow
                id="setting-prediction"
                label="Prediction"
                hint="Extrapolates the cursor ahead to hide latency. Can overshoot on sudden stops."
                value={t.predictionMs}
                min={0}
                max={40}
                step={2}
                format={(v) => (v ? `${v} ms` : 'Off')}
                onChange={(v) => update({ predictionMs: v })}
              />
              <Row
                label="Smooth between camera frames"
                hint="Off by default for the lowest latency. On: smoother motion with 30 fps cameras, at the cost of about 10 ms more lag (never more than one display frame)."
                htmlFor="setting-upsample"
              >
                <Switch id="setting-upsample" data-testid="setting-upsample" checked={t.upsample} onCheckedChange={(v) => update({ upsample: v })} />
              </Row>
              <SliderRow
                id="setting-cursor-speed"
                label="Cursor speed"
                hint="Gain around the screen centre: above 1 reaches the edges with less arm travel."
                value={t.cursorSpeed}
                min={0.6}
                max={2.5}
                step={0.05}
                format={(v) => `${v.toFixed(2)}×`}
                onChange={(v) => update({ cursorSpeed: v })}
              />
              <Row label="Active area" hint="The part of the camera image that maps to the whole screen. Smaller = less reaching.">
                <div className="grid w-full grid-cols-[auto_1fr] items-center gap-x-3 gap-y-3 text-xs text-muted-foreground">
                  <span aria-hidden>Across</span>
                  <Slider
                    data-testid="setting-area-x"
                    aria-label="Active area, horizontal"
                    min={0}
                    max={1}
                    step={0.01}
                    minStepsBetweenThumbs={10}
                    value={[t.activeArea.x0, t.activeArea.x1]}
                    onValueChange={(v) => update({ activeArea: { x0: v[0]!, x1: v[1]! } })}
                  />
                  <span aria-hidden>Up/down</span>
                  <Slider
                    data-testid="setting-area-y"
                    aria-label="Active area, vertical"
                    min={0}
                    max={1}
                    step={0.01}
                    minStepsBetweenThumbs={10}
                    value={[t.activeArea.y0, t.activeArea.y1]}
                    onValueChange={(v) => update({ activeArea: { y0: v[0]!, y1: v[1]! } })}
                  />
                </div>
              </Row>
              <SliderRow
                id="setting-pinch-grace"
                label="Keep a pinch through tracking gaps"
                hint="How long a pinching hand may vanish (fast moves blur the camera image) before its drag is dropped."
                value={t.pinchLostGraceMs}
                min={150}
                max={800}
                step={50}
                format={(v) => `${v} ms`}
                onChange={(v) => update({ pinchLostGraceMs: v })}
              />
              <Row label="Mirror" hint="Selfie view: moving your hand right moves the cursor right." htmlFor="setting-mirror">
                <Switch id="setting-mirror" data-testid="setting-mirror" checked={t.mirror} onCheckedChange={(v) => update({ mirror: v })} />
              </Row>
              <Row label="Simulate hand with mouse" hint="Debug: the pointer becomes a hand. Button = pinch, right button = middle pinch, keys 1–5 = poses, Alt = second hand." htmlFor="setting-simulate">
                <Switch
                  id="setting-simulate"
                  data-testid="setting-simulate"
                  checked={chrome.simulate}
                  onCheckedChange={(v) => void app.setSimulate(v)}
                />
              </Row>
              <Section title="Fine-tuning" hint="Debounces against phantom detections, and list scrolling. Change one at a time." />
              <SliderRow
                id="setting-new-hand-delay"
                label="New hand delay"
                hint="A hand that just appeared cannot pinch for this long — stops a hand that enters the frame already pinched from grabbing."
                value={t.pinch.minTrackMs}
                min={0}
                max={500}
                step={25}
                format={(v) => (v ? `${v} ms` : 'Off')}
                onChange={(v) => update({ pinch: { minTrackMs: v } })}
              />
              <SliderRow
                id="setting-join-delay"
                label="Second hand delay"
                hint="How long a second pinch must last before it joins a running gesture as a two-hand zoom."
                value={t.twoHand.joinMs}
                min={0}
                max={300}
                step={10}
                format={(v) => (v ? `${v} ms` : 'Off')}
                onChange={(v) => update({ twoHand: { joinMs: v } })}
              />
              <SliderRow
                id="setting-scroll-slop"
                label="Scroll start distance"
                hint="How far a pinch on a list must move before it scrolls instead of pressing."
                value={t.handUi.scrollSlopPx}
                min={4}
                max={48}
                step={2}
                format={(v) => `${v} px`}
                onChange={(v) => update({ handUi: { scrollSlopPx: v } })}
              />
              <div className="pt-3">
                <Button data-testid="settings-reset" variant="ghost" size="sm" onClick={reset}>
                  <RotateCcw /> Reset gestures & tracking to defaults
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="camera" className="divide-y divide-border">
              <Row label="Camera" htmlFor="setting-device">
                <Select
                  value={cam.deviceId ?? 'default'}
                  onValueChange={(v) => void app.hands.camera.setDevice(v === 'default' ? null : v)}
                  onOpenChange={(o) => o && void app.hands.camera.refreshDevices()}
                >
                  <SelectTrigger id="setting-device" data-testid="setting-device" className="w-full sm:w-60">
                    <SelectValue placeholder="Default camera" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default camera</SelectItem>
                    {cam.devices
                      .filter((d) => d.deviceId)
                      .map((d) => (
                        <SelectItem key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </Row>
              <Row label="Quality" hint="Higher resolution tracks small or distant hands better but costs inference time." htmlFor="setting-quality">
                <Select value={cam.quality} onValueChange={(v) => void app.hands.camera.setQuality(v as CameraQuality)}>
                  <SelectTrigger id="setting-quality" data-testid="setting-quality" className="w-full sm:w-52">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low (480p)</SelectItem>
                    <SelectItem value="medium">Medium (640×480)</SelectItem>
                    <SelectItem value="high">High (720p)</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
              <Row label="Camera on" hint={cameraHint(tracker, chrome.simulate)} htmlFor="setting-camera">
                <Switch id="setting-camera" data-testid="setting-camera" checked={tracker.cameraOn} onCheckedChange={() => app.toggleCamera()} />
              </Row>
              <Row label="Camera preview" hint="The small picture-in-picture with your tracked hand." htmlFor="setting-preview">
                <Switch
                  id="setting-preview"
                  data-testid="setting-preview"
                  checked={!chrome.previewHidden}
                  onCheckedChange={(v) => app.setPreviewHidden(!v)}
                />
              </Row>
              <p className="pt-3 text-xs leading-relaxed text-muted-foreground">
                Video is processed on this device and never leaves it. Model:{' '}
                {tracker.delegate ? `${tracker.delegate} delegate` : 'not loaded (it loads when the camera turns on)'}
                {tracker.runtime ? `, inference in ${tracker.runtime === 'worker' ? 'a background worker' : 'the main thread'}` : ''}.
              </p>
            </TabsContent>

            <TabsContent value="display" className="divide-y divide-border">
              <Row
                label="Snapping"
                hint={`Moved and resized images snap to other images’ edges, centres and equal gaps, with guide lines. Hold ${MOD} while dragging to place freely. Shortcut ⇧S.`}
                htmlFor="setting-snap"
              >
                <Switch id="setting-snap" data-testid="setting-snap" checked={t.snap.enabled} onCheckedChange={(v) => update({ snap: { enabled: v } })} />
              </Row>
              <Row label="Performance HUD" hint="Tracking fps, inference time, end-to-end latency, pinch ratio and render fps." htmlFor="setting-hud">
                <Switch id="setting-hud" data-testid="setting-hud" checked={chrome.hud} onCheckedChange={(v) => app.setHud(v)} />
              </Row>
              <p className="pt-3 text-xs leading-relaxed text-muted-foreground">
                Motion follows your system’s “reduce motion” setting: camera glides and animations are turned off when it is on.
              </p>
            </TabsContent>
          </ScrollFade>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
