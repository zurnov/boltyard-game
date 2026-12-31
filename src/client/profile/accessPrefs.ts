// Accessibility settings (issue #61): how sprint, zoom, scoreboard and interact respond to their
// keys, how much the camera shakes, whether shots kick the camera, and reduced motion. Pure; the
// values live in the profile's settings (`settings.access`), which stay on this device. The
// server never sees them: it only gets the held flag bits the input builds from them.
//
//   Sprint      Hold / Toggle (a toggled sprint ends when the robot stops moving)
//   Zoom        Toggle / Hold
//   Scoreboard  Hold / Toggle
//   Interact    Hold / Latch (a tap keeps F held until tapped again, the objective completes, or
//               the robot dies or leaves the zone)
//   Shake       0–100 % of the camera shake; at 0 hit-stop is off too
//   Recoil kick shots pull the camera in a little, on or off
//   Reduced motion  Auto (the OS preference) / On / Off: stops HUD pulses and halves the shake

export type HoldOrToggle = 'hold' | 'toggle';
export type InteractMode = 'hold' | 'latch';
export type ReducedMotion = 'auto' | 'on' | 'off';
/** The actions whose key can be held or toggled (inputModes.ts). */
export type InputModeKey = 'sprint' | 'zoom' | 'scoreboard' | 'interact';

export interface AccessPrefs {
  sprint: HoldOrToggle;
  zoom: HoldOrToggle;
  scoreboard: HoldOrToggle;
  interact: InteractMode;
  /** Camera shake multiplier, 0..1. */
  shake: number;
  recoilKick: boolean;
  reducedMotion: ReducedMotion;
}

export const HOLD_OR_TOGGLE: readonly HoldOrToggle[] = ['hold', 'toggle'];
export const INTERACT_MODES: readonly InteractMode[] = ['hold', 'latch'];
export const REDUCED_MOTION: readonly ReducedMotion[] = ['auto', 'on', 'off'];
export const MODE_LABELS: Record<HoldOrToggle | InteractMode, string> = { hold: 'Hold', toggle: 'Toggle', latch: 'Latch' };
export const REDUCED_MOTION_LABELS: Record<ReducedMotion, string> = { auto: 'Auto (system setting)', on: 'On', off: 'Off' };

/** Shake multiplier while reduced motion is on. */
const REDUCED_SHAKE = 0.5;

export function defaultAccessPrefs(): AccessPrefs {
  return { sprint: 'hold', zoom: 'toggle', scoreboard: 'hold', interact: 'hold', shake: 1, recoilKick: true, reducedMotion: 'auto' };
}

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;
}

/** Stored accessibility settings, repaired value by value (a save from before #61 gets the defaults). */
export function normalizeAccessPrefs(raw: unknown): AccessPrefs {
  const d = defaultAccessPrefs();
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const shake = typeof r.shake === 'number' && Number.isFinite(r.shake) ? Math.min(1, Math.max(0, r.shake)) : d.shake;
  return {
    sprint: pick(r.sprint, HOLD_OR_TOGGLE, d.sprint),
    zoom: pick(r.zoom, HOLD_OR_TOGGLE, d.zoom),
    scoreboard: pick(r.scoreboard, HOLD_OR_TOGGLE, d.scoreboard),
    interact: pick(r.interact, INTERACT_MODES, d.interact),
    shake,
    recoilKick: typeof r.recoilKick === 'boolean' ? r.recoilKick : d.recoilKick,
    reducedMotion: pick(r.reducedMotion, REDUCED_MOTION, d.reducedMotion),
  };
}

/** Is reduced motion in force? `osReduce`: the OS asks for it (`prefers-reduced-motion: reduce`). */
export function reducedMotionOn(p: AccessPrefs, osReduce: boolean): boolean {
  return p.reducedMotion === 'auto' ? osReduce : p.reducedMotion === 'on';
}

/** The multiplier on camera shake: the slider, halved under reduced motion. 0 also turns hit-stop off. */
export function effectiveShake(p: AccessPrefs, osReduce: boolean): number {
  return p.shake * (reducedMotionOn(p, osReduce) ? REDUCED_SHAKE : 1);
}
