// Shared weapon helpers: mount/aim geometry (all guns converge on the crosshair, §2.4), spread,
// hitscan rays (incl. penetration), hit resolution.

import { AIM_PIVOT_HEIGHT, PENETRATION_FALLOFF, PENETRATION_MAX_OBSTACLES } from '../../shared/constants';
import { aimDir, cross, deg2rad, normalize, rotateYaw, sub } from '../../shared/math';
import { AIM_ORIGIN_CEILING_GAP, aimOriginAt, muzzleOffset, ROBOT_VISUAL_TOP, robotVisualTop, twinMuzzleOffset } from '../../shared/robotLayout';
import type { BarrelDef } from '../../shared/catalog';
import { Rng } from '../../shared/rng';
import type { RobotId, Vec3, WeaponSide } from '../../shared/types';
import { weaponSide } from '../../shared/types';
import { applyDamage, damageDevice } from '../damage';
import { shotRaycast } from '../lagComp';
import { MASK_MAP_ONLY, shotMask, type ColliderTag, type RayHit } from '../physics';
import { damageProp } from '../props';
import type { Robot, WeaponState } from '../Robot';
import type { World } from '../World';
import type { WeaponTickContext } from './registry';

// ---------------------------------------------------------------- geometry

/**
 * Chest-height eye of a robot (line of sight, cover and lob range checks). NOT where the aim
 * starts: the aim line starts at aimOrigin (P0).
 */
export function aimPivot(r: Robot): Vec3 {
  return [r.pos[0], r.pos[1] + r.hoverHeight + AIM_PIVOT_HEIGHT, r.pos[2]];
}

/**
 * Aim origin P0 for a ground point (§2.4 aim model): the world's aimOriginRise above the robot's visual
 * top (by head, shared/robotLayout.ts), lowered only under a low ceiling of static map geometry
 * (never props) so it stays AIM_ORIGIN_CEILING_GAP below it. The client camera calls this with
 * the rendered pose and the sim with the robot's pose, so both cast the very same line.
 */
export function aimOriginFor(world: World, pos: Vec3, hover: number, top: number = ROBOT_VISUAL_TOP): Vec3 {
  const o = aimOriginAt(pos, hover, top, world.aimOriginRise);
  const y0 = pos[1] + hover + Math.min(top, ROBOT_VISUAL_TOP) - 0.6;
  const up = world.physics.raycast([pos[0], y0, pos[2]], [0, 1, 0], o[1] - y0 + AIM_ORIGIN_CEILING_GAP, MASK_MAP_ONLY, (t) => t.kind === 'prop');
  if (up) o[1] = Math.max(y0, y0 + up.distance - AIM_ORIGIN_CEILING_GAP);
  return o;
}

/** A robot's aim origin P0. */
export function aimOrigin(world: World, r: Robot): Vec3 {
  return aimOriginFor(world, r.pos, r.hoverHeight, robotVisualTop(r.loadout.head));
}

/** Direction of the aim line: exactly the input's aim angles (the camera's view direction). */
export function aimLineDir(r: Robot): Vec3 {
  return aimDir(r.aimYaw, r.aimPitch);
}

/**
 * World position of weapon i's muzzle (upper-body frame; arm pitch ignored). A Twin weapon
 * fires from barrel `weapons[i].muzzle` (0 / 1, set by the weapon loop before each round).
 */
export function muzzlePos(r: Robot, i: number): Vec3 {
  const twin = r.weaponStats(i)?.twin;
  const o = rotateYaw(twin ? twinMuzzleOffset(i, r.weapons[i]?.muzzle ?? 0) : muzzleOffset(i), r.upperYaw);
  return [r.pos[0] + o[0], r.pos[1] + o[1] + r.hoverHeight, r.pos[2] + o[2]];
}

/** Direction the guns point with no target: the upper body's facing plus aim pitch. */
export function gunDir(r: Robot): Vec3 {
  return aimDir(r.upperYaw, r.aimPitch);
}

/**
 * Reference direction of the MAX_CONVERGE_DEG limit: the upper body's facing (yaw), pitched
 * from the chest pivot at the crosshair point. The limit stops side guns crossing wildly or
 * firing sideways at point-blank range; it must not depend on how high P0 sits (from P0 a
 * robot 10 m away is ~20° below level, from the muzzles ~2°).
 */
export function convergeRef(world: World, r: Robot): Vec3 {
  const p = aimPoint(world, r);
  const c = aimPivot(r);
  const pitch = Math.atan2(p[1] - c[1], Math.max(0.5, Math.hypot(p[0] - c[0], p[2] - c[2])));
  return aimDir(r.upperYaw, pitch);
}

/** Ignore predicate for rays: skip the shooter's own modules, dead robots and capsules. */
export function ignoreRobot(world: World, robotId: RobotId | null): (t: ColliderTag) => boolean {
  return (t) => {
    if (t.kind === 'part') {
      if (t.robotId === robotId) return true;
      const r = world.getRobot(t.robotId);
      return !r || !r.alive;
    }
    return t.kind === 'capsule';
  };
}

// ---------------------------------------------------------------- convergence (§2.4)
// All guns aim at ONE point: the crosshair point. aimYaw/aimPitch are the camera's own view
// angles, and the camera sits on the line through the aim origin P0 along them, so the
// screen-centre ray is the line P0 → aimDir(aimYaw, aimPitch). The sim (and the server) casts
// that line itself: no extra input field, nothing a client can forge beyond the yaw/pitch it
// already sends. Every gun then fires from its own muzzle toward the point (≤ 15° turn).

/** Crosshair distance when the aim ray hits nothing (sky / beyond the map). */
export const AIM_FAR = 250;
/** Closest crosshair distance used for convergence (a wall touching the robot). */
export const AIM_NEAR = 1.5;
/** Largest angle a gun turns from the body's facing toward the crosshair point (close range). */
export const MAX_CONVERGE_DEG = 15;

interface AimCache {
  tick: number;
  key: number;
  /** Issue #56: the tick the robots were rewound to for this ray (null: none). */
  rewind: number | null;
  point: Vec3;
  dist: number;
}
const aimCache = new WeakMap<Robot, AimCache>();

/**
 * The crosshair point: first robot module or world surface (beyond the robot itself) on the
 * aim line from P0 along the aim angles, out to AIM_FAR (sky → the point at AIM_FAR). Cached
 * per robot per tick and pose, so every gun of a robot shares one ray cast. During a
 * lag-compensated shot (issue #56) the other robots are where the shooter saw them, so the guns
 * converge on the robot under its crosshair as it was drawn.
 */
export function aimPoint(world: World, r: Robot): Vec3 {
  const key = r.aimYaw * 5.27 + r.upperYaw * 7.13 + r.aimPitch * 3.71 + r.pos[0] * 0.917 + r.pos[1] * 1.33 + r.pos[2] * 0.611 + r.hoverHeight;
  const rewind = world.lagComp?.active ?? null;
  const c = aimCache.get(r);
  if (c && c.tick === world.tick && c.key === key && c.rewind === rewind) return c.point;
  const o = aimOrigin(world, r);
  const d = aimLineDir(r);
  const hit = shotRaycast(world, o, d, AIM_FAR, shotMask(r.team), ignoreRobot(world, r.id));
  const dist = hit ? Math.max(hit.distance, AIM_NEAR) : AIM_FAR;
  const point: Vec3 = [o[0] + d[0] * dist, o[1] + d[1] * dist, o[2] + d[2] * dist];
  aimCache.set(r, { tick: world.tick, key, rewind, point, dist });
  return point;
}

/**
 * Direction from `from` toward `to`, turned at most MAX_CONVERGE_DEG away from `facing`
 * (so at point-blank range or with the crosshair on a wall touching the robot the side guns
 * never cross wildly or fire backwards; they fire as converged as the limit allows).
 */
export function convergeDir(facing: Vec3, from: Vec3, to: Vec3): Vec3 {
  const g = normalize(facing);
  const raw = sub(to, from);
  const len = Math.hypot(raw[0], raw[1], raw[2]);
  if (len < 1e-4) return g;
  const t: Vec3 = [raw[0] / len, raw[1] / len, raw[2] / len];
  const c = t[0] * g[0] + t[1] * g[1] + t[2] * g[2];
  const cMax = Math.cos(deg2rad(MAX_CONVERGE_DEG));
  if (c >= cMax) return t;
  // Rotate from g toward t by exactly MAX_CONVERGE_DEG.
  let perp: Vec3 = [t[0] - g[0] * c, t[1] - g[1] * c, t[2] - g[2] * c];
  const pl = Math.hypot(perp[0], perp[1], perp[2]);
  if (pl < 1e-6) return g; // straight behind: keep facing
  perp = [perp[0] / pl, perp[1] / pl, perp[2] / pl];
  const sMax = Math.sin(deg2rad(MAX_CONVERGE_DEG));
  return [g[0] * cMax + perp[0] * sMax, g[1] * cMax + perp[1] * sMax, g[2] * cMax + perp[2] * sMax];
}

/**
 * Base direction of a shot from weapon i before spread: from its own muzzle toward the
 * crosshair point (§2.4 — every gun converges on the one centre crosshair).
 */
export function shotDir(world: World, r: Robot, i: number): Vec3 {
  return convergeDir(convergeRef(world, r), muzzlePos(r, i), aimPoint(world, r));
}

/**
 * Render hook (§2.4): how weapon i's mount should turn so it visibly points at the crosshair
 * point — yaw relative to the upper body's facing (+ = toward the robot's left, sim yaw
 * convention) and absolute pitch, both radians, within ±MAX_CONVERGE_DEG of the facing.
 */
export function weaponAimAngles(world: World, r: Robot, i: number): { yaw: number; pitch: number } {
  const d = shotDir(world, r, i);
  const yaw = Math.atan2(d[0], d[2]);
  let rel = yaw - r.upperYaw;
  while (rel > Math.PI) rel -= 2 * Math.PI;
  while (rel < -Math.PI) rel += 2 * Math.PI;
  return { yaw: rel, pitch: Math.asin(Math.max(-1, Math.min(1, d[1]))) };
}

/**
 * Line-of-fire state of one weapon side for the HUD's side ticks: null when the side has no
 * mounted weapon; `blocked` when cover between the side's muzzle and the crosshair point
 * stops the shot short; `outOfRange` when the crosshair point is beyond every gun on that side;
 * `impact` is where that side's shots actually land when they will not reach the crosshair
 * point (blocked by cover, or turned away by the MAX_CONVERGE_DEG limit at point-blank
 * range), else null — the HUD marks it so a shot never surprises the player.
 */
export function sideFireState(world: World, r: Robot, side: WeaponSide): { blocked: boolean; outOfRange: boolean; impact: Vec3 | null } | null {
  let n = 0;
  let range = 0;
  const m: Vec3 = [0, 0, 0];
  for (let i = 0; i < r.weapons.length; i++) {
    const s = r.weaponStats(i);
    if (!s || !r.weapons[i]!.mounted || weaponSide(i) !== side) continue;
    const p = muzzlePos(r, i);
    m[0] += p[0];
    m[1] += p[1];
    m[2] += p[2];
    range = Math.max(range, s.range);
    n++;
  }
  if (n === 0) return null;
  const o: Vec3 = [m[0] / n, m[1] / n, m[2] / n];
  const p = aimPoint(world, r);
  const d = convergeDir(convergeRef(world, r), o, p);
  const want = Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]);
  const reach = Math.min(want, range);
  const end = shotEnd(world, r, o, d, want, range);
  const blocked = end.hit && end.dist < reach - SHOT_REACH_TOL;
  // the side's shot lands away from the crosshair point (cover, or the convergence limit)
  const off = Math.hypot(end.point[0] - p[0], end.point[1] - p[1], end.point[2] - p[2]);
  const impact = blocked || (want <= range && off > SHOT_REACH_TOL) ? end.point : null;
  return { blocked, outOfRange: want > range, impact };
}

/** A shot "reaches" the crosshair point when it ends within this distance of it (HUD marker rule). */
export const SHOT_REACH_TOL = 0.5;

/**
 * Where a spread-free shot from `o` along `d` ends when aimed at a crosshair point `want` metres
 * away with a gun of `range`: the first surface or robot hit (up to a little past the point),
 * else the point at min(want, range) along the ray.
 */
export function shotEnd(world: World, r: Robot, o: Vec3, d: Vec3, want: number, range: number): { point: Vec3; dist: number; hit: boolean } {
  const len = Math.min(want + SHOT_REACH_TOL, range);
  const h = world.physics.raycast(o, d, len, shotMask(r.team), ignoreRobot(world, r.id));
  if (h) return { point: h.point, dist: h.distance, hit: true };
  const t = Math.min(want, range);
  return { point: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], dist: t, hit: false };
}

// ---------------------------------------------------------------- spread (issue #138)
// Every round's spread comes from its own seed, a hash of (match seed, robot, life, weapon slot,
// round number, pellet). The sim and the client's FirePredictor compute the same seed for the
// same round (the round number is the weapon's `shotsFired`, which snapshots carry), so a
// predicted tracer or projectile goes exactly where the server's shot went. Weapons never draw
// from the match RNG (world.rng).

/** One step of a 32-bit integer hash (murmur3's finaliser over an FNV-style fold). */
function mix(h: number, v: number): number {
  h = Math.imul(h ^ (v >>> 0), 16777619) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Seed of one round's (or pellet's) spread. `life` counts the robot's deaths (shotsFired restarts each life). */
export function shotSeed(matchSeed: number, robotId: RobotId, life: number, weapon: number, round: number, pellet: number): number {
  let h = 2166136261;
  for (const v of [matchSeed, robotId, life, weapon, round, pellet]) h = mix(h, v | 0);
  return h;
}

/** The round a weapon is firing, as both the sim and the predictor number it. */
export interface RoundRef {
  world: World;
  robot: Robot;
  /** Weapon slot 0..3. */
  index: number;
  stats: SpreadStats;
  /** The weapon's state (its bloom); the predictor passes its own predicted copy. */
  state: Pick<WeaponState, 'bloom'>;
  /** Index of this round in the weapon's `shotsFired` count for this life (0 = first). */
  round: number;
}

/** What spread needs from a weapon's resolved stats. */
export type SpreadStats = { spreadDeg: number; barrel: Pick<BarrelDef, 'pattern' | 'bloom'>; mechanism: { mods: { spread?: number } } };

/**
 * Direction of pellet / rocket `pellet` of a round, around its unspread direction `base`: a
 * seeded point in the spread cone (issue #143: for kinetic automatics the live, centre-biased
 * cone of spreadNow), or (issue #142) the barrel's fixed pattern point plus its seeded jitter.
 */
export function roundSpread(ref: RoundRef, base: Vec3, pellet = 0): Vec3 {
  const { world, robot, index, stats, round } = ref;
  const seed = shotSeed(world.seed, robot.id, robot.deaths, index, round, pellet);
  const pattern = stats.barrel.pattern;
  if (stats.barrel.bloom) return spreadDir(base, spreadNow(robot, stats, ref.state), seed, true);
  if (!pattern) return spreadDir(base, stats.spreadDeg, seed);
  const o = pattern.offsets[pellet % pattern.offsets.length]!;
  return spreadDir(patternDir(base, o[0] * stats.spreadDeg, o[1] * stats.spreadDeg), pattern.jitterDeg, seed);
}

// ---------------------------------------------------------------- bloom (issue #143)
// Kinetic automatics: a near-exact first round, a cone that grows while the trigger is held,
// recovery shortly after release, and a small running penalty. The sim's weapon loop and the
// FirePredictor both call tickBloom every tick and addBloom after every round, so the predicted
// cone is the server's; the HUD reads spreadNow for the crosshair ticks.

/** Speed fraction of top speed where running starts to cost accuracy (walking below it is free). */
export const MOVE_SPREAD_DEADZONE = 0.3;
/** Running penalty multiplier while sprinting or in the air (jump pads). */
export const MOVE_SPREAD_SPRINT = 1.5;

/**
 * Current spread half-angle (°) of a weapon: for kinetic automatics base + bloom + running,
 * scaled by the mechanism's spread modifier; for anything else its fixed `spreadDeg`.
 */
export function spreadNow(r: Robot, stats: SpreadStats, state: Pick<WeaponState, 'bloom'>): number {
  const b = stats.barrel.bloom;
  if (!b) return stats.spreadDeg;
  const speed = Math.hypot(r.vel[0], r.vel[2]);
  const top = Math.max(0.1, r.stats.topSpeed);
  const run = r.sprinting || !r.grounded ? MOVE_SPREAD_SPRINT : Math.max(0, Math.min(1, (speed / top - MOVE_SPREAD_DEADZONE) / (1 - MOVE_SPREAD_DEADZONE)));
  return (b.base + Math.min(state.bloom, b.max - b.base) + b.move * run) * (1 + (stats.mechanism.mods.spread ?? 0));
}

/** One tick of bloom recovery (call every tick, before the weapon fires). */
export function tickBloom(stats: SpreadStats, state: Pick<WeaponState, 'bloom' | 'bloomRest'>, dt: number): void {
  const b = stats.barrel.bloom;
  if (!b) return;
  if (state.bloom <= 0) {
    // at rest: a fixed value, so a resting weapon's state (and its snapshot) stops changing
    state.bloom = 0;
    state.bloomRest = BLOOM_AT_REST;
    return;
  }
  state.bloomRest += dt;
  if (state.bloomRest > b.delay) state.bloom = Math.max(0, state.bloom - b.recover * dt);
}

/** `bloomRest` of a weapon whose cone has fully recovered (any value past every barrel's delay). */
export const BLOOM_AT_REST = 99;

/** A round was fired: the cone grows (call after the round's spread was rolled). */
export function addBloom(stats: SpreadStats, state: Pick<WeaponState, 'bloom' | 'bloomRest'>): void {
  const b = stats.barrel.bloom;
  if (!b) return;
  state.bloom = Math.min(b.max - b.base, state.bloom + b.perShot);
  state.bloomRest = 0;
}

/** `dir` turned `rightDeg` to the right and `upDeg` up, in the view's own frame (fixed to the view, no roll). */
export function patternDir(dir: Vec3, rightDeg: number, upDeg: number): Vec3 {
  const d = normalize(dir);
  const { u, v } = viewFrame(d);
  const x = Math.tan(deg2rad(rightDeg));
  const y = Math.tan(deg2rad(upDeg));
  return normalize([d[0] + u[0] * x + v[0] * y, d[1] + u[1] * x + v[1] * y, d[2] + u[2] * x + v[2] * y]);
}

/** Right (u) and up (v) unit vectors of a view looking along unit `d` (world up, unless looking straight up or down). */
function viewFrame(d: Vec3): { u: Vec3; v: Vec3 } {
  const up: Vec3 = Math.abs(d[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(cross(d, up));
  return { u, v: cross(u, d) };
}

/**
 * Direction within a cone of half-angle `spreadDeg` around `dir`, chosen by `seed`: uniform over
 * the cone's disc, or with `centreBiased` a triangular radius (the mean of two uniforms, as
 * Source's FX_FireBullets), so more rounds land near the centre while the edge stays the edge.
 */
export function spreadDir(dir: Vec3, spreadDeg: number, seed: number, centreBiased = false): Vec3 {
  if (spreadDeg <= 0) return normalize(dir);
  const rng = new Rng(seed);
  const d = normalize(dir);
  const { u, v } = viewFrame(d);
  const a = rng.next() * Math.PI * 2;
  const k = centreBiased ? (rng.next() + rng.next()) / 2 : Math.sqrt(rng.next());
  const t = Math.tan(deg2rad(spreadDeg)) * k;
  return normalize([
    d[0] + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * t,
    d[1] + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * t,
    d[2] + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * t,
  ]);
}

// ---------------------------------------------------------------- hitscan rays

export interface ShotResult {
  hit: RayHit | null;
  end: Vec3;
  /** Map obstacles crossed (penetrating shots). */
  obstacles: number;
}

/** Fire one ray from weapon ctx.index's muzzle. Damages the module or device it hits. */
export function fireRay(ctx: WeaponTickContext, dir: Vec3, range: number, damage: number): ShotResult {
  const { world, robot, index, stats } = ctx;
  const from = muzzlePos(robot, index);
  const hit = shotRaycast(world, from, dir, range, shotMask(robot.team), ignoreRobot(world, robot.id));
  const end: Vec3 = hit ? hit.point : [from[0] + dir[0] * range, from[1] + dir[1] * range, from[2] + dir[2] * range];
  let didHit = false;
  if (hit) didHit = resolveHit(world, hit, damage, { robotId: robot.id, weaponId: stats.barrel.id });
  if (didHit) robot.shotsHit++;
  world.emit({ type: 'shot', robotId: robot.id, weapon: index, weaponId: stats.barrel.id, from, to: end, hit: didHit });
  return { hit, end, obstacles: 0 };
}

/** Map geometry a penetrating shot passes through (static map, props, elevator columns). */
export function isObstacle(t: ColliderTag): boolean {
  return t.kind === 'map' || t.kind === 'prop' || t.kind === 'elevator';
}

/**
 * Penetrating ray (§2.5): passes through map geometry (props included — a prop it crosses
 * takes the shot's damage at that point), damage halves per obstacle crossed. Robots,
 * shields and devices stop it.
 */
export function firePenetratingRay(ctx: WeaponTickContext, dir: Vec3, range: number, damage: number): ShotResult {
  const { world, robot, index, stats } = ctx;
  const from = muzzlePos(robot, index);
  const d = normalize(dir);
  let origin = from;
  let left = range;
  let dmg = damage;
  let obstacles = 0;
  let hit: RayHit | null = null;
  const ignore = ignoreRobot(world, robot.id);
  for (let guard = 0; guard < PENETRATION_MAX_OBSTACLES + 2 && left > 0.01; guard++) {
    hit = shotRaycast(world, origin, d, left, shotMask(robot.team), ignore);
    if (!hit || !isObstacle(hit.tag)) break;
    // Terrain is solid ground, not a wall: a shot stops in a hill (issue #89).
    if (hit.tag.kind === 'map' && hit.tag.terrain) break;
    const exit = world.physics.exitDistance(hit.collider, hit.point, d, left - hit.distance);
    if (hit.tag.kind === 'prop') damageProp(world, hit.tag.index, dmg, { robotId: robot.id, weaponId: stats.barrel.id }, hit.point);
    if (exit === null || obstacles >= PENETRATION_MAX_OBSTACLES) break;
    obstacles++;
    dmg *= PENETRATION_FALLOFF;
    const travelled = hit.distance + exit + 0.02;
    left -= travelled;
    origin = [origin[0] + d[0] * travelled, origin[1] + d[1] * travelled, origin[2] + d[2] * travelled];
    hit = null;
  }
  const end: Vec3 = hit ? hit.point : [origin[0] + d[0] * Math.max(0, left), origin[1] + d[1] * Math.max(0, left), origin[2] + d[2] * Math.max(0, left)];
  let didHit = false;
  if (hit && !isObstacle(hit.tag)) didHit = resolveHit(world, hit, dmg, { robotId: robot.id, weaponId: stats.barrel.id });
  if (didHit) robot.shotsHit++;
  world.emit({ type: 'shot', robotId: robot.id, weapon: index, weaponId: stats.barrel.id, from, to: end, hit: didHit });
  return { hit, end, obstacles };
}

/**
 * Apply direct damage for a ray hit. Returns true if a robot or device was damaged (props
 * take the damage too but do not count as hits for accuracy).
 */
export function resolveHit(world: World, hit: RayHit, damage: number, src: { robotId: RobotId | null; weaponId: string }): boolean {
  const t = hit.tag;
  if (t.kind === 'part') {
    const target = world.getRobot(t.robotId);
    if (target) return applyDamage(world, target, t.slot, damage, src, { pos: hit.point }) > 0;
  } else if (t.kind === 'device') {
    const e = world.devices.find((d) => d.id === t.entityId);
    if (e) {
      damageDevice(world, e, damage, src);
      return true;
    }
  } else if (t.kind === 'prop') {
    damageProp(world, t.index, damage, src, hit.point);
  }
  return false;
}
