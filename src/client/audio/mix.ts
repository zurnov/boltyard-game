// Mix rules: the pure decisions behind "not annoying" (Sfx.ts applies them). Movement is silent
// at rest and capped far under the weapons; loudness falls with distance; a sound sits where it
// is (panned, never into one ear only, darker behind and through walls); a sound never repeats
// the same variant back to back; rapid fire is rate-limited per source; and when the voice cap
// is reached, the most important sounds keep their voices.

import type { FrameType } from '../../shared/catalog';

/** Below this speed (m/s) a robot is at rest: no movement sound at all. */
const REST_SPEED = 0.4;
/** Movement never gets louder than this (a weapon shot plays at about 1). */
export const MOVE_CEILING = 0.32;
const KIND_GAIN: Record<FrameType, number> = { tracker: 1, wheeler: 0.85, hover: 0.8, walker: 0 };

/**
 * Gain of a robot's movement loop: 0 at rest, rising with speed (eased), never above
 * MOVE_CEILING, half when airborne; legs have no loop (their sound is footfalls).
 */
export function movementGain(speed: number, topSpeed: number, kind: FrameType, grounded: boolean): number {
  if (!(speed > REST_SPEED)) return 0;
  const x = Math.min(1, (speed - REST_SPEED) / Math.max(0.5, topSpeed - REST_SPEED));
  return MOVE_CEILING * KIND_GAIN[kind] * x ** 0.7 * (grounded ? 1 : 0.5);
}

/** Pitch of a movement loop: low when slow, up to +50% at top speed. */
export function movementRate(speed: number, topSpeed: number): number {
  const x = Math.min(1.3, Math.max(0, speed - REST_SPEED) / Math.max(0.5, topSpeed - REST_SPEED));
  return 0.8 + 0.4 * x;
}

/** Past this distance (m) a sound is not played at all. */
export const MAX_DISTANCE = 80;

/** Distance falloff: full within 4 m, half at 20 m, nothing past MAX_DISTANCE. */
export function distanceGain(d: number): number {
  if (d > MAX_DISTANCE) return 0;
  return 1 / (1 + (Math.max(0, d - 4) / 16) ** 2);
}

/**
 * The cutoff that means "not muffled": under the 16 kHz Nyquist limit of the 32 kHz context (a
 * higher value is clamped with a console warning) and above everything the files hold (the build
 * low-passes each category at 10 kHz or lower).
 */
export const OPEN_CUTOFF = 15000;
/**
 * Widest pan for a sound straight to the side. With the equal-power panner this leaves the far ear
 * about 8.7 dB under the near one: clearly from that side on headphones, never in one ear only.
 */
const PAN_MAX = 0.55;
/** A wall between the listener and the sound: this much of the level, and highs cut to this. */
const OCCLUDED_GAIN = 0.5;
const OCCLUDED_CUTOFF = 1500;

/** The listener's orientation: right vector and horizontal forward (both unit length). */
export interface Ear {
  rx: number;
  ry: number;
  rz: number;
  fx: number;
  fz: number;
}

/**
 * Where a sound sits for the listener, from its offset (dx, dy, dz) to the listener point (the
 * player's robot): gain (distance falloff), pan (toward the side it is on, capped at PAN_MAX,
 * centred when it is at the robot itself), low-pass cutoff (darker with distance, darker still
 * behind and much darker through a wall). `mono` (issue #62, the "Mono audio" setting) puts every
 * sound in the middle and keeps the rest (falloff, the darker rear, walls). Writes into `out` and
 * returns it.
 */
export function placeSound<T extends { gain: number; pan: number; cutoff: number; dist: number }>(out: T, dx: number, dy: number, dz: number, ear: Ear, occluded: boolean, mono = false): T {
  const d = Math.hypot(dx, dy, dz);
  out.dist = d;
  if (d > MAX_DISTANCE) {
    out.gain = 0;
    out.pan = 0;
    out.cutoff = OPEN_CUTOFF;
    return out;
  }
  let gain = distanceGain(d);
  let cutoff = OPEN_CUTOFF / (1 + Math.max(0, d - 4) / 12);
  const lateral = d > 1e-6 ? (dx * ear.rx + dy * ear.ry + dz * ear.rz) / d : 0;
  out.pan = PAN_MAX * Math.max(-1, Math.min(1, lateral)) * Math.min(1, d / 4);
  // behind: a touch quieter and darker (stereo alone cannot tell front from back); fades in from 3 m
  const hd = Math.hypot(dx, dz);
  const behind = hd > 1e-6 ? Math.max(0, -(dx * ear.fx + dz * ear.fz) / hd) : 0;
  const w = behind * Math.min(1, Math.max(0, (d - 3) / 5));
  gain *= 1 - 0.22 * w;
  cutoff *= 1 - 0.5 * w;
  if (occluded) {
    gain *= OCCLUDED_GAIN;
    cutoff = Math.min(cutoff, OCCLUDED_CUTOFF);
  }
  if (mono) out.pan = 0;
  out.gain = gain;
  out.cutoff = Math.min(OPEN_CUTOFF, cutoff);
  return out;
}

/**
 * Left and right levels of a mono sound through a StereoPannerNode at `pan` (the Web Audio
 * equal-power law): at 0 both ears get 0.7071.
 */
export function panLevels(pan: number): [left: number, right: number] {
  const x = ((Math.max(-1, Math.min(1, pan)) + 1) / 2) * (Math.PI / 2);
  return [Math.cos(x), Math.sin(x)];
}

/** A variant index in [0, n), never `last` when there is a choice. `rnd` returns [0, 1). */
export function pickVariant(n: number, last: number, rnd: () => number = Math.random): number {
  if (n <= 1) return 0;
  if (last < 0 || last >= n) return Math.min(n - 1, Math.floor(rnd() * n));
  const k = Math.min(n - 2, Math.floor(rnd() * (n - 1)));
  return k >= last ? k + 1 : k;
}

/** At most one play per key per interval (rapid fire, footfalls, repeated impacts). */
export class RateLimiter {
  private next = new Map<string, number>();

  allow(key: string, now: number, interval: number): boolean {
    if (now < (this.next.get(key) ?? -Infinity)) return false;
    this.next.set(key, now + interval);
    if (this.next.size > 512) for (const [k, t] of this.next) if (t < now) this.next.delete(k);
    return true;
  }
}

/** Voice priorities: higher keeps its voice when the cap is reached. */
export const PRIORITY = { ambient: 1, far: 2, near: 3, own: 4, ui: 5 } as const;
/** Enemy combat sounds closer than this (m) count as near. */
export const NEAR_DISTANCE = 20;

/**
 * `combat` = shots, hits, explosions; `ambient` = movement, pick-up spawns, scenery; `ui` = menus
 * and alerts. Local = the player's own weapons and hits on the player.
 */
export function priorityOf(o: { local: boolean; dist: number; kind: 'combat' | 'ambient' | 'ui' }): number {
  if (o.kind === 'ui') return PRIORITY.ui;
  if (o.kind === 'ambient') return PRIORITY.ambient;
  if (o.local) return PRIORITY.own;
  return o.dist < NEAR_DISTANCE ? PRIORITY.near : PRIORITY.far;
}

/**
 * Which voice a new sound of `priority` replaces when the cap is reached: the oldest of the
 * lowest-priority voices, if it ranks below the new sound; -1 = drop the new sound instead.
 */
export function chooseVictim(voices: readonly { priority: number; started: number }[], priority: number): number {
  let best = -1;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i]!;
    if (v.priority >= priority) continue;
    const b = best >= 0 ? voices[best]! : null;
    if (!b || v.priority < b.priority || (v.priority === b.priority && v.started < b.started)) best = i;
  }
  return best;
}
