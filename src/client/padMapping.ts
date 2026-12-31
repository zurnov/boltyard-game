// Gamepad mapping (issue #60). Pure: the default layout of a `mapping === 'standard'` pad, and
// the stick maths. A Gamepad-shaped snapshot goes in; the move vector, the look vector and the
// held actions come out. padReader.ts runs it over getGamepads() snapshots; gamepad.ts is the
// browser side.
//
// Sticks use a radial deadzone, rescaled: inside the inner radius the stick reads 0, past the
// outer radius it reads 1, and in between the length runs 0..1 linearly in the stick's own
// direction. Movement keeps that linear length (half tilt ≈ half speed; the sim keeps analog
// magnitudes, sim/movement.ts strafeDir). Look puts it through a response curve (lookCurve) and
// turns at a yaw / pitch rate in degrees per second, times the frame's seconds (camera.turn).
//
// Look feel (owner report 2026-11-15, measured with scripts/pad-feel.mjs): #60's inner deadzone
// 0.12 and pure x² curve turned 1.9°/s at a 0.2 push and 0.3°/s at 0.15, so a tiny push for a head
// shot did nothing. The defaults now: inner 0.08 (a new Xbox pad rests up to ~0.065 off centre),
// outer 0.92, and a curve with a linear share, 0.25·m + 0.75·m² (its slope past the deadzone is
// never 0; a 0.2 push turns ~10°/s), pitch 150°/s. So that turning around is not slow on that
// gentle curve, holding the stick at full tilt adds yaw speed (TurnRamp: after 0.1 s, over 0.25 s,
// up to +160°/s; never while zoomed), as Apex's extra yaw, Halo's look acceleration and
// Overwatch's dual zone do. There is no smoothing filter: at a held deflection the turn is rate ×
// the frame's real seconds, exact at any frame rate and pad report rate (pad-feel: 0 % jitter).
//
// The layout is a table so later work (#64 glyphs, #66 rebinding) can read and change it without
// touching the reader. Issue #67: the tuning comes from the player's controller settings
// (profile/padPrefs.ts padTuning): deadzones, curve, per-axis rates, inversion per axis of each
// stick and swapped sticks, all applied here. No aim assist of any kind lives here (#68 is
// slowdown only, opt-in, and separate: aimSlowdown.ts).

import type { Action } from './bindings';

/**
 * Something a pad button can do: every bindable action (bindings.ts, issue #66). By default the
 * sticks move and look, so the move and look actions have no button; a player may give them one.
 */
export type PadAction = Action;

/** Button indices of the W3C "standard" mapping (https://w3c.github.io/gamepad/#remapping). */
export const STD = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  VIEW: 8,
  MENU: 9,
  L3: 10,
  R3: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
  HOME: 16,
} as const;

/** Axis indices of the standard mapping: left stick 0/1, right stick 2/3 (down and right are +). */
export const STD_AXES = { LX: 0, LY: 1, RX: 2, RY: 3 } as const;

/** Action → standard button index, for the actions that have a button (bindings.ts padLayout). One button per action. */
export type PadLayout = Readonly<Partial<Record<PadAction, number>>>;

/**
 * The default layout (matches the two-trigger gun model): triggers fire the guns of their side,
 * bumpers the devices (LB = Q, RB = E), L3 sprints, R3 zooms, X interacts, Y pings, the D-pad
 * switches weapons 1–4 (up, right, down, left), View holds the scoreboard, Menu pauses.
 */
export const DEFAULT_PAD_LAYOUT: PadLayout = {
  fireL: STD.LT,
  fireR: STD.RT,
  device1: STD.LB,
  device2: STD.RB,
  sprint: STD.L3,
  zoom: STD.R3,
  interact: STD.X,
  callout: STD.Y,
  toggle1: STD.UP,
  toggle2: STD.RIGHT,
  toggle3: STD.DOWN,
  toggle4: STD.LEFT,
  scoreboard: STD.VIEW,
  pause: STD.MENU,
};

/** The weapon slot (1–4) each toggle action switches. */
export const TOGGLE_SLOT: Readonly<Partial<Record<PadAction, number>>> = { toggle1: 1, toggle2: 2, toggle3: 3, toggle4: 4 };

/** Stick and trigger tuning (#67: from the controller settings, profile/padPrefs.ts padTuning). */
export interface PadTuning {
  /** Left stick radial deadzone, inner and outer radius (0..1). */
  moveInner: number;
  moveOuter: number;
  /** Right stick radial deadzone, inner and outer radius (0..1). */
  lookInner: number;
  lookOuter: number;
  /** Look response curve (lookCurve): output = lookLinear · m + (1 − lookLinear) · m ^ lookExponent. */
  lookExponent: number;
  lookLinear: number;
  /** Turn rate at full deflection, degrees per second. */
  yawRateDeg: number;
  pitchRateDeg: number;
  /** Turn acceleration (TurnRamp): extra yaw at full tilt, °/s (0: off), after a delay (s), ramped in over a time (s). */
  turnAccelDeg: number;
  turnAccelDelay: number;
  turnAccelRamp: number;
  /** A trigger fires from this value (0..1) and lets go below `triggerRelease`. */
  triggerPress: number;
  triggerRelease: number;
  /** Flip an axis of a stick after the deadzone (#67). */
  invertLookX: boolean;
  invertLookY: boolean;
  invertMoveX: boolean;
  invertMoveY: boolean;
  /** Left-handed (#67): the right stick moves, the left one looks. */
  swapSticks: boolean;
}

export const DEFAULT_PAD_TUNING: Readonly<PadTuning> = {
  moveInner: 0.15,
  moveOuter: 0.95,
  lookInner: 0.08,
  lookOuter: 0.92,
  lookExponent: 2,
  lookLinear: 0.25,
  yawRateDeg: 200,
  pitchRateDeg: 150,
  turnAccelDeg: 160,
  turnAccelDelay: 0.1,
  turnAccelRamp: 0.25,
  triggerPress: 0.3,
  triggerRelease: 0.2,
  invertLookX: false,
  invertLookY: false,
  invertMoveX: false,
  invertMoveY: false,
  swapSticks: false,
};

/** A 2D stick vector. */
export type Stick = readonly [number, number];

/** The parts of a browser Gamepad the pad code reads (a fake in tests). */
export interface GamepadLike {
  readonly index: number;
  readonly id: string;
  readonly mapping: string;
  readonly connected: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  /** When the browser last saw this pad's data change (issue #65: unchanged snapshots are skipped). */
  readonly timestamp?: number;
}

/** What a pad is doing, read from one snapshot. */
export interface PadState {
  /** Left stick, deadzoned: x right, y forward (moveX / moveY), length 0..1. */
  move: [number, number];
  /** Right stick, deadzoned, before the look curve: x right, y down (as the axes). */
  look: [number, number];
  /** Actions whose button is down. */
  held: Set<PadAction>;
}

/** Buttons read by their analog value with hysteresis (the triggers); the rest by `pressed`. */
const ANALOG: ReadonlySet<number> = new Set([STD.LT, STD.RT]);

/** Axis `i` of a snapshot; a missing or broken axis reads 0. */
export const axis = (gp: GamepadLike, i: number): number => {
  const v = gp.axes[i];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

/** Is button `i` down? A trigger fires from `triggerPress` and, if it was down, holds to `triggerRelease`. */
export function buttonDown(gp: GamepadLike, i: number, wasDown: boolean, t: PadTuning): boolean {
  const b = gp.buttons[i];
  if (!b) return false;
  if (ANALOG.has(i)) return b.value >= (wasDown ? t.triggerRelease : t.triggerPress);
  return b.pressed || b.value > 0.5;
}

/** Read one snapshot. `prevHeld`: the actions held after the last read (trigger hysteresis). */
export function readPad(gp: GamepadLike, prevHeld: ReadonlySet<PadAction>, layout: PadLayout, t: PadTuning): PadState {
  const [m, l] = t.swapSticks ? [MOVE_RIGHT, LOOK_LEFT] : [MOVE_LEFT, LOOK_RIGHT];
  const [mx, my] = radialDeadzone(axis(gp, m[0]), axis(gp, m[1]), t.moveInner, t.moveOuter);
  const [lx, ly] = radialDeadzone(axis(gp, l[0]), axis(gp, l[1]), t.lookInner, t.lookOuter);
  const held = new Set<PadAction>();
  for (const a of Object.keys(layout) as PadAction[]) {
    const i = layout[a];
    if (i !== undefined && buttonDown(gp, i, prevHeld.has(a), t)) held.add(a);
  }
  return { move: [flip(mx, t.invertMoveX), flip(-my, t.invertMoveY)], look: [flip(lx, t.invertLookX), flip(ly, t.invertLookY)], held };
}

/** The axis pairs of each stick, for swapped sticks (#67). */
const MOVE_LEFT = [STD_AXES.LX, STD_AXES.LY] as const;
const LOOK_RIGHT = [STD_AXES.RX, STD_AXES.RY] as const;
const MOVE_RIGHT = LOOK_RIGHT;
const LOOK_LEFT = MOVE_LEFT;

/** `v`, negated when `on`; never −0. */
const flip = (v: number, on: boolean): number => (v === 0 ? 0 : on ? -v : v);

/**
 * A radial deadzone, rescaled: 0 inside `inner`, length 1 from `outer` out, linear between,
 * in the stick's own direction.
 */
export function radialDeadzone(x: number, y: number, inner: number, outer: number): [number, number] {
  const m = Math.hypot(x, y);
  if (!(m > inner)) return [0, 0];
  const t = Math.min(1, (m - inner) / Math.max(1e-6, outer - inner));
  return [(x / m) * t, (y / m) * t];
}

/** The look response curve: deadzoned stick length 0..1 → share of the full turn rate 0..1. */
export function lookCurve(m: number, t: PadTuning): number {
  if (!(m > 0)) return 0;
  const x = Math.min(1, m);
  return t.lookLinear * x + (1 - t.lookLinear) * Math.pow(x, t.lookExponent);
}

/**
 * The camera turn for one frame, radians: `look` is the deadzoned right stick, `dt` the frame's
 * real seconds, `extraYawDeg` the turn acceleration's extra yaw rate (TurnRamp). Right turns to
 * −yaw and stick up (−y) to +pitch, as the mouse does (camera.addLook).
 */
export function lookDelta(look: Stick, t: PadTuning, dt: number, extraYawDeg = 0): [number, number] {
  const m = Math.hypot(look[0], look[1]);
  if (m <= 0) return [0, 0];
  const k = lookCurve(m, t) / m;
  const rad = Math.PI / 180;
  const dyaw = -look[0] * k * (t.yawRateDeg + extraYawDeg) * rad * dt;
  const dpitch = -look[1] * k * t.pitchRateDeg * rad * dt;
  return [dyaw === 0 ? 0 : dyaw, dpitch === 0 ? 0 : dpitch];
}

/** Turn acceleration starts once the deadzoned look stick is this long, and holds down to TURN_RAMP_OFF. */
export const TURN_RAMP_ON = 0.95;
export const TURN_RAMP_OFF = 0.9;

/**
 * Turn acceleration at full tilt (yaw only). Pure state: how long the look stick has been held at
 * (nearly) full tilt. `step` once per drawn frame with the deadzoned stick length `m` and the
 * frame's real seconds; it returns the extra yaw rate (°/s) for that frame: none for
 * `turnAccelDelay`, then a linear ramp over `turnAccelRamp` up to `turnAccelDeg`. Below
 * TURN_RAMP_OFF, while not `allowed` (zoomed) or switched off, it is 0 and starts over. It only
 * ever adds to a turn the player's stick asks for (lookDelta): at rest there is nothing to add to.
 */
export class TurnRamp {
  /** Seconds held at full tilt; −1: not held. */
  private held = -1;

  step(m: number, dt: number, t: PadTuning, allowed = true): number {
    const on = allowed && t.turnAccelDeg > 0 && m >= (this.held >= 0 ? TURN_RAMP_OFF : TURN_RAMP_ON);
    if (!on) {
      this.held = -1;
      return 0;
    }
    this.held = Math.max(0, this.held) + Math.max(0, dt);
    const k = t.turnAccelRamp > 0 ? (this.held - t.turnAccelDelay) / t.turnAccelRamp : this.held >= t.turnAccelDelay ? 1 : 0;
    return t.turnAccelDeg * Math.max(0, Math.min(1, k));
  }

  reset(): void {
    this.held = -1;
  }
}
