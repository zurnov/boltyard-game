// Controller rumble cues (issue #60). Pure: a frame's sim events go in and the effect to play
// comes out: short and low, and only when the pad is the device in use with vibration on
// (gamepad.ts plays it, if the browser can: Chrome / Edge / Safari have `vibrationActuator`,
// Firefox does not and is skipped silently).
//
//   hurt         the player's robot takes damage
//   heavyFire    the player's robot fires a heavy (class H) barrel
//   destroyed    the player's robot is destroyed
//
// The gate keeps 80 ms between effects (a new effect cuts the one playing off), and a weaker cue
// never cuts off a stronger one that is still playing; a stronger one always may.

import { findPart } from '../shared/catalog';
import type { RobotId } from '../shared/types';
import type { SimEvent } from '../sim/events';

/** A dual-rumble effect (GamepadHapticActuator.playEffect parameters) and its rank. */
export interface RumbleEffect {
  readonly duration: number;
  readonly strongMagnitude: number;
  readonly weakMagnitude: number;
  readonly priority: number;
}

export const RUMBLE = {
  heavyFire: { duration: 70, strongMagnitude: 0.35, weakMagnitude: 0.2, priority: 1 },
  hurt: { duration: 100, strongMagnitude: 0.3, weakMagnitude: 0.3, priority: 2 },
  destroyed: { duration: 400, strongMagnitude: 0.8, weakMagnitude: 0.5, priority: 3 },
} as const satisfies Record<string, RumbleEffect>;

/** `e` at the player's vibration strength (#67, settings.pad.rumbleStrength): both motors scaled, capped at full. */
export function scaleRumble(e: RumbleEffect, strength: number): RumbleEffect {
  if (strength === 1) return e;
  return { ...e, strongMagnitude: Math.min(1, e.strongMagnitude * strength), weakMagnitude: Math.min(1, e.weakMagnitude * strength) };
}

/** Least time between two effects of equal or lower rank, ms. */
export const RUMBLE_GAP_MS = 80;

function heavyBarrel(weaponId: string): boolean {
  const p = findPart(weaponId);
  return p?.category === 'barrel' && p.cls === 'H';
}

/** The strongest cue in a frame's events for the player's robot `me`, or null. */
export function rumbleCue(events: readonly SimEvent[], me: RobotId): RumbleEffect | null {
  let best: RumbleEffect | null = null;
  const take = (c: RumbleEffect): void => {
    if (!best || c.priority > best.priority) best = c;
  };
  for (const e of events) {
    if (e.type === 'robotDestroyed' && e.robotId === me) take(RUMBLE.destroyed);
    else if (e.type === 'damage' && e.targetId === me && e.amount > 0) take(RUMBLE.hurt);
    else if ((e.type === 'shot' || e.type === 'coneShot') && e.robotId === me && e.weapon !== null && heavyBarrel(e.weaponId)) take(RUMBLE.heavyFire);
    else if (e.type === 'projectileSpawned' && e.robotId === me && heavyBarrel(e.weaponId)) take(RUMBLE.heavyFire);
  }
  return best;
}

/** Decides whether an effect may start now (see the header). */
export class RumbleGate {
  private last: { effect: RumbleEffect; at: number } | null = null;

  /** May `effect` start at `now` (ms)? If so it is taken as playing from now. */
  allow(effect: RumbleEffect, now: number): boolean {
    const l = this.last;
    if (l && effect.priority <= l.effect.priority) {
      if (now - l.at < RUMBLE_GAP_MS) return false;
      if (effect.priority < l.effect.priority && now - l.at < l.effect.duration) return false;
    }
    this.last = { effect, at: now };
    return true;
  }
}
