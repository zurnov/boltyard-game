// Aim slowdown for controller players (issue #68). Pure: the reticle ray and the enemy robots the
// player can see go in; a multiplier on the right stick's own turn comes out.
//
// Owner's decision (2026-11-14): slowdown only, opt-in (Settings → Controls, off by default), for
// controller players. No magnetism and no rotation: the camera never turns on its own. The factor
// only scales the turn the player's stick asks for (applySlowdown), so a stick at rest never
// moves the camera, targets or not, and the mouse never goes through here. Bots are not affected
// (they do not aim through the camera). Pad use is disclosed: input frames carry a "pad drove this
// frame" bit, and the lobby and scoreboard mark pad pilots (shared/net/protocol.ts).
//
// The numbers (researched against Halo's friction cones, Destiny's angle cones, Witchfire's two
// circles and the GDC talk on console aim assist; no game publishes its exact multiplier):
//   - SLOWDOWN_FACTOR 0.55 at full strength (the stick turns at 55 % of its rate).
//   - The zone is measured as the reticle ray's miss distance from the robot's centre: full
//     strength within ZONE_INNER (the chassis plus a little), easing out (smoothstep) to nothing
//     at ZONE_OUTER. Measured about the robot, it covers less of the screen far away, as a
//     target-sized zone should; its outer edge is held to ZONE_MIN_DEG…ZONE_MAX_DEG of view angle
//     (the inner edge scaled with it), so it never fills the screen point blank and stays usable
//     at range. Zoomed, the same factor: the zone shrinks in degrees with the zoom by itself.
//   - Full strength up to RANGE_FULL of the longest range of the robot's guns, fading to nothing
//     at that range.
//   - Never through a wall (beyond the first world surface the ray meets) or on a robot out of
//     sight, never on a veiled or hidden enemy (issue #40: the caller passes only robots this
//     player could see), never behind the player.
//   - Eased in over ~70 ms and out over ~35 ms (easeSlowdown), so the stick never feels a step.

import type { Vec3 } from '../shared/types';

/** The stick's turn is multiplied by this at full strength. */
export const SLOWDOWN_FACTOR = 0.55;
/** Miss distance (m) from a robot's centre with full strength, and where it has eased out. */
export const ZONE_INNER = 0.9;
export const ZONE_OUTER = 1.9;
/** The zone's outer edge as a view angle is held to this range (degrees). */
export const ZONE_MIN_DEG = 1.5;
export const ZONE_MAX_DEG = 7;
/** Full strength up to this fraction of the guns' range, then a fade to none at the range. */
export const RANGE_FULL = 0.75;
/** Easing time constants (s): taking hold, letting go. */
const ENGAGE_TAU = 0.07;
const RELEASE_TAU = 0.035;

export interface SlowdownInput {
  /** The setting is on, a controller drives the look, and the room allows it. Off: factor 1. */
  on: boolean;
  /** The reticle ray: the aim origin and the unit aim direction. */
  origin: Vec3;
  dir: Vec3;
  /** Centres of the enemy robots that may count: alive and seen by this player (no veiled or hidden ones). */
  targets: readonly Vec3[];
  /** The longest range of the robot's guns (m); 0: none. */
  range: number;
  /** Distance along the ray to the first world surface (Infinity: none). */
  wallDist: number;
  /** Whether a robot centre is in plain view from the origin (asked only for robots in the zone). */
  inSight: (c: Vec3) => boolean;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const DEG = Math.PI / 180;

/** How strongly one robot centre `c` holds the reticle, 0..1 (before the line-of-sight check). */
function strength(i: SlowdownInput, c: Vec3): number {
  const v: Vec3 = [c[0] - i.origin[0], c[1] - i.origin[1], c[2] - i.origin[2]];
  const t = v[0] * i.dir[0] + v[1] * i.dir[1] + v[2] * i.dir[2];
  if (!(t > 0) || t > i.range || t > i.wallDist) return 0;
  const miss = Math.hypot(v[0] - i.dir[0] * t, v[1] - i.dir[1] * t, v[2] - i.dir[2] * t);
  const outer = Math.atan(ZONE_OUTER / t);
  const held = Math.max(ZONE_MIN_DEG * DEG, Math.min(ZONE_MAX_DEG * DEG, outer));
  const inner = Math.atan(ZONE_INNER / t) * (held / outer);
  const zone = 1 - smoothstep(inner, held, Math.atan2(miss, t));
  const full = RANGE_FULL * i.range;
  const fade = t <= full ? 1 : (i.range - t) / (i.range - full);
  return zone * fade;
}

/** The multiplier on the stick's turn this frame: SLOWDOWN_FACTOR..1, 1 when off or nothing is near the reticle. */
export function slowdownFactor(i: SlowdownInput): number {
  if (!i.on || !(i.range > 0)) return 1;
  let best = 0;
  for (const c of i.targets) {
    const s = strength(i, c);
    if (s > best && i.inSight(c)) best = s;
  }
  return 1 - (1 - SLOWDOWN_FACTOR) * best;
}

/** The stick's turn [yaw, pitch] scaled by `factor` (held to 0..1): never a turn of its own, never faster. */
export function applySlowdown(turn: readonly [number, number], factor: number): [number, number] {
  const k = Math.max(0, Math.min(1, factor));
  const y = turn[0] * k;
  const p = turn[1] * k;
  return [y === 0 ? 0 : y, p === 0 ? 0 : p];
}

/** The applied factor eased toward `target` over a frame of `dt` s: slower taking hold than letting go. */
export function easeSlowdown(current: number, target: number, dt: number): number {
  const tau = target < current ? ENGAGE_TAU : RELEASE_TAU;
  const next = current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / tau));
  return Math.abs(next - target) < 1e-4 ? target : next;
}
