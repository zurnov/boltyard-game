// Controller settings (issues #60, #67, #68). Pure; stored per device in the profile's settings
// (`settings.pad`), never sent to the server.
//
//   Sprint (L3)      Toggle (default on a pad) / Hold, through #61's ActionModes (padActions.ts)
//   Vibration        short, low rumble on taking damage, firing a heavy gun or being destroyed;
//                    on/off and a strength (#67)
//   Stick tuning     #67: look rates per axis (yaw, pitch), the look stick's inner and outer
//                    deadzone and the move stick's, the response curve (precision, linear,
//                    exponential, or a custom exponent and linear share), inversion per axis of
//                    each stick, and swapped sticks (left-handed). padTuning turns them into the
//                    stick maths' PadTuning; the defaults are exactly DEFAULT_PAD_TUNING.
//   Turn accel.      Holding the look stick at full tilt adds yaw speed (padMapping.ts TurnRamp):
//                    on/off, the extra speed and the ramp time (owner report 2026-11-15)
//   Aim slowdown     #68: opt-in, off by default (aimSlowdown.ts)
//   seen             a controller has driven a battle on this device: Settings shows the stick
//                    rows from then on (#67)
//
// `?padtune=` (padTuneOverride) overrides any of the stick numbers for one page, for quick
// experiments, without storing them: e.g. `?padtune=inner:0.05,curve:linear,yaw:240,extra:200`.

import { DEFAULT_PAD_TUNING, type PadTuning } from '../padMapping';
import { HOLD_OR_TOGGLE, type HoldOrToggle } from './accessPrefs';

export type PadCurve = 'precision' | 'linear' | 'exponential' | 'custom';
export const PAD_CURVES: readonly PadCurve[] = ['precision', 'linear', 'exponential', 'custom'];
export const PAD_CURVE_LABELS: Record<PadCurve, string> = { precision: 'Precision', linear: 'Linear', exponential: 'Exponential', custom: 'Custom' };

export interface PadPrefs {
  sprint: HoldOrToggle;
  rumble: boolean;
  /** Multiplier on every rumble cue's strength (#67). */
  rumbleStrength: number;
  /** Turn rate at full deflection, degrees per second (#67). */
  yawRate: number;
  pitchRate: number;
  /** Look stick radial deadzone, inner and outer radius (0..1). */
  lookInner: number;
  lookOuter: number;
  /** Move stick radial deadzone, inner and outer radius (0..1). */
  moveInner: number;
  moveOuter: number;
  curve: PadCurve;
  /** The exponent of the custom curve. */
  exponent: number;
  /** The linear share of the custom curve (0: a pure power curve; padMapping.ts lookCurve). */
  linearShare: number;
  /** Turn acceleration at full tilt (padMapping.ts TurnRamp): on, the extra yaw (°/s) and its ramp time (s). */
  turnAccel: boolean;
  turnAccelExtra: number;
  turnAccelRamp: number;
  invertLookX: boolean;
  invertLookY: boolean;
  invertMoveX: boolean;
  invertMoveY: boolean;
  /** Left-handed: the right stick moves, the left one looks. */
  swapSticks: boolean;
  /** #68: aim slowdown while the reticle is over an enemy (opt-in). */
  slowdown: boolean;
  /** A controller has driven a battle on this device (Settings shows the stick rows). */
  seen: boolean;
}

/** Slider ranges and steps of the numeric settings. Each reaches at least ±50 % of its default where the scale allows (XAG 107). */
export const PAD_RANGES = {
  rumbleStrength: { min: 0.25, max: 1.5, step: 0.05 },
  yawRate: { min: 60, max: 450, step: 10 },
  pitchRate: { min: 40, max: 320, step: 10 },
  lookInner: { min: 0, max: 0.4, step: 0.01 },
  lookOuter: { min: 0.5, max: 1, step: 0.01 },
  moveInner: { min: 0, max: 0.4, step: 0.01 },
  moveOuter: { min: 0.5, max: 1, step: 0.01 },
  exponent: { min: 1, max: 4, step: 0.1 },
  linearShare: { min: 0, max: 1, step: 0.05 },
  turnAccelExtra: { min: 20, max: 400, step: 10 },
  turnAccelRamp: { min: 0, max: 1, step: 0.05 },
} as const;
export type PadNumberKey = keyof typeof PAD_RANGES;

/** The outer deadzone stays at least this far outside the inner one. */
const DEADZONE_GAP = 0.1;
/** The named curves: [exponent, linear share] (padMapping.ts lookCurve). */
const CURVE_SHAPE: Record<Exclude<PadCurve, 'custom'>, readonly [number, number]> = {
  precision: [DEFAULT_PAD_TUNING.lookExponent, DEFAULT_PAD_TUNING.lookLinear],
  linear: [1, 0],
  exponential: [2, 0],
};

export function defaultPadPrefs(): PadPrefs {
  const t = DEFAULT_PAD_TUNING;
  return {
    sprint: 'toggle',
    rumble: true,
    rumbleStrength: 1,
    yawRate: t.yawRateDeg,
    pitchRate: t.pitchRateDeg,
    lookInner: t.lookInner,
    lookOuter: t.lookOuter,
    moveInner: t.moveInner,
    moveOuter: t.moveOuter,
    curve: 'precision',
    exponent: t.lookExponent,
    linearShare: t.lookLinear,
    turnAccel: t.turnAccelDeg > 0,
    turnAccelExtra: t.turnAccelDeg,
    turnAccelRamp: t.turnAccelRamp,
    invertLookX: false,
    invertLookY: false,
    invertMoveX: false,
    invertMoveY: false,
    swapSticks: false,
    slowdown: false,
    seen: false,
  };
}

type PadBoolKey = 'rumble' | 'turnAccel' | 'invertLookX' | 'invertLookY' | 'invertMoveX' | 'invertMoveY' | 'swapSticks' | 'slowdown' | 'seen';

/** Stored controller settings, repaired value by value (a save from before #60 or #67 gets the defaults). */
export function normalizePadPrefs(raw: unknown): PadPrefs {
  const d = defaultPadPrefs();
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const num = (k: PadNumberKey): number => {
    const v = r[k];
    const { min, max } = PAD_RANGES[k];
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d[k];
  };
  const bool = (k: PadBoolKey): boolean => (typeof r[k] === 'boolean' ? (r[k] as boolean) : d[k]);
  const lookInner = num('lookInner');
  const moveInner = num('moveInner');
  return {
    sprint: (HOLD_OR_TOGGLE as readonly unknown[]).includes(r.sprint) ? (r.sprint as HoldOrToggle) : d.sprint,
    rumble: bool('rumble'),
    rumbleStrength: num('rumbleStrength'),
    yawRate: num('yawRate'),
    pitchRate: num('pitchRate'),
    lookInner,
    lookOuter: Math.max(num('lookOuter'), Math.min(PAD_RANGES.lookOuter.max, lookInner + DEADZONE_GAP)),
    moveInner,
    moveOuter: Math.max(num('moveOuter'), Math.min(PAD_RANGES.moveOuter.max, moveInner + DEADZONE_GAP)),
    curve: (PAD_CURVES as readonly unknown[]).includes(r.curve) ? (r.curve as PadCurve) : d.curve,
    exponent: num('exponent'),
    linearShare: num('linearShare'),
    turnAccel: bool('turnAccel'),
    turnAccelExtra: num('turnAccelExtra'),
    turnAccelRamp: num('turnAccelRamp'),
    invertLookX: bool('invertLookX'),
    invertLookY: bool('invertLookY'),
    invertMoveX: bool('invertMoveX'),
    invertMoveY: bool('invertMoveY'),
    swapSticks: bool('swapSticks'),
    slowdown: bool('slowdown'),
    seen: bool('seen'),
  };
}

/** #60/#67's look defaults, replaced by the look-feel defaults (2026-11-15). */
const OLD_LOOK_DEFAULTS: Readonly<Partial<Record<keyof PadPrefs, unknown>>> = { curve: 'exponential', lookInner: 0.12, lookOuter: 0.95, pitchRate: 140 };

/**
 * A stored `pad` from a save before settings version 5: each look value still at #60/#67's old
 * default becomes the new default (a choice cannot be told apart from the old default, as with
 * Stage 10's quality); every other value is kept. Repair it with normalizePadPrefs afterwards.
 */
export function upgradeOldPadDefaults(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const r = { ...(raw as Record<string, unknown>) };
  for (const [k, v] of Object.entries(OLD_LOOK_DEFAULTS)) if (r[k] === v) delete r[k];
  return r;
}

/** The stick maths' tuning for these settings (the trigger points and the turn acceleration's delay stay the defaults). */
export function padTuning(p: PadPrefs): PadTuning {
  const [lookExponent, lookLinear] = p.curve === 'custom' ? [p.exponent, p.linearShare] : CURVE_SHAPE[p.curve];
  return {
    ...DEFAULT_PAD_TUNING,
    moveInner: p.moveInner,
    moveOuter: p.moveOuter,
    lookInner: p.lookInner,
    lookOuter: p.lookOuter,
    lookExponent,
    lookLinear,
    yawRateDeg: p.yawRate,
    pitchRateDeg: p.pitchRate,
    turnAccelDeg: p.turnAccel ? p.turnAccelExtra : 0,
    turnAccelRamp: p.turnAccelRamp,
    invertLookX: p.invertLookX,
    invertLookY: p.invertLookY,
    invertMoveX: p.invertMoveX,
    invertMoveY: p.invertMoveY,
    swapSticks: p.swapSticks,
  };
}

/** `?padtune=` short names → the settings they set. */
const PADTUNE_KEYS: Readonly<Record<string, PadNumberKey | 'curve' | 'turnAccel'>> = {
  inner: 'lookInner',
  outer: 'lookOuter',
  minner: 'moveInner',
  mouter: 'moveOuter',
  curve: 'curve',
  exp: 'exponent',
  lin: 'linearShare',
  yaw: 'yawRate',
  pitch: 'pitchRate',
  accel: 'turnAccel',
  extra: 'turnAccelExtra',
  ramp: 'turnAccelRamp',
};

/**
 * Quick experiments: `search` (location.search) with `padtune=key:value,…` overrides those
 * settings for this page, repaired as stored ones are (never stored). Keys: inner, outer (look
 * stick deadzones), minner, mouter (move stick), curve (precision / linear / exponential /
 * custom), exp, lin (the custom curve's exponent and linear share), yaw, pitch (°/s), accel (1 / 0),
 * extra (°/s), ramp (s). Unknown keys and bad values are ignored.
 */
export function padTuneOverride(p: PadPrefs, search: string): PadPrefs {
  let spec: string | null = null;
  try {
    spec = new URLSearchParams(search).get('padtune');
  } catch {
    spec = null;
  }
  if (!spec) return p;
  const raw: Record<string, unknown> = { ...p };
  for (const part of spec.split(',')) {
    const [k, v] = part.split(':');
    const key = Object.prototype.hasOwnProperty.call(PADTUNE_KEYS, k?.trim() ?? '') ? PADTUNE_KEYS[k!.trim()] : undefined;
    if (!key || v === undefined) continue;
    const val = v.trim();
    if (key === 'curve') raw.curve = val;
    else if (key === 'turnAccel') {
      if (val === '1' || val === 'on') raw.turnAccel = true;
      else if (val === '0' || val === 'off') raw.turnAccel = false;
    } else if (val !== '' && Number.isFinite(Number(val))) raw[key] = Number(val);
  }
  return normalizePadPrefs(raw);
}
