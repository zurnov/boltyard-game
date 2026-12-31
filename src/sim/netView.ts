// Issue #40: what each team's clients are sent of the world. Pure: no physics, no DOM, no Node.
//
// The server keeps the whole state; every client is sent its team's VIEW of it, so a modified
// browser cannot read what an honest one never shows:
//  - never the server's RNG state (clients do not draw from it: FirePredictor has its own);
//  - no position for an enemy hidden under Veil far from every robot of the team.
//
// The rule is conservative: anything an honest client can see, hear or be shown must still
// arrive in time. An honest client already draws no veiled enemy at any distance (RobotView,
// name tags, effects) and no radar contact for one unless its own Ping runs (status.radarContacts),
// but it does HEAR one: footfalls and movement loops play within 25 m of the listener (Sfx
// OTHER_MOVE_RANGE), and the listener is the camera, up to 13.5 m behind the robot it follows
// (camera SPECTATE_DIST; 10 m boom in play). 45 m from every robot of the team covers that with
// 6 m to spare (more than half a second at any robot's top speed), so a hidden robot is never
// one that could be heard. An enemy is hidden from a team when all of these hold:
//  - it is alive and its Veil is running (firing, death or expiry ends Veil, and with it this);
//  - it carries no objective (the HUD marks a carried battery or bomb over its carrier);
//  - no weapon of it spins or beams (Sfx plays the spin-down whirr and beam hum up to 80 m away);
//  - no robot of the team has Ping running (the radar would show every robot);
//  - the team has a robot alive (with none left, its pilots spectate any robot, enemies too);
//  - it is farther than VEIL_HIDE_DISTANCE on the ground plane from every robot of the team,
//    wrecks included (a dead pilot's camera orbits its wreck).
// A client with no team (none in a running match today) gets no veiled robot at any distance.
//
// A hidden robot keeps its entry, so the delta chain stays index-stable and the scoreboard,
// health and effects keep updating, but its position is replaced by HIDDEN_POS (under every map:
// the mirror World parks its collider there, so local prediction never bumps into a ghost where
// it was last seen), its movement, aim, sprint, terrain and jump-pad state are blanked, and
// `hidden: true` tells NetDriver not to interpolate toward the parking spot. While it stays
// hidden its entry does not change, so it costs nothing in the deltas. One visible difference
// for an honest shooter: a predicted tracer aimed at such a robot no longer stops on it (it
// used to stop on a robot the player could not see); the server's hit still shows as before.
//
// Issue #131 (step 2) adds:
//  - Buried enemy mines: an enemy mine once buried (mine.ts `data.buried`; the client already
//    hides it from the team, deviceView.ts) keeps its entry, so the list stays index-stable and
//    its hit points still update, but its position is HIDDEN_POS and its yaw 0. A client with no
//    team gets no buried mine's position. (An unburied mine is drawn for everyone, so it is sent.)
//  - Events per team (eventsFor): an event that would tell a team where a robot hidden from it
//    is, or where a buried enemy mine is, is cut down to what an honest client of that team
//    shows or plays. A hidden robot is veiled (drawn near-invisible) and at least 45 m from every
//    robot of the team, so mostly it is heard: Sfx plays positional events up to 80 m from the
//    listener (mix.ts MAX_DISTANCE), which is up to 13.5 m from the robot it follows. So within
//    EARSHOT (100 m, on the ground plane) of some robot of the team, wrecks included, such an
//    event is sent with its position rounded to EVENT_GRID (4 m) on the ground plane (height
//    kept: the sound cues show above / below): from 31 m away or more that moves the sound by 5
//    degrees at most. Beyond EARSHOT it is not sent. Per kind, about a hidden robot:
//     - deviceUsed: Veil exactly (the robot was in the team's view the snapshot before: Veil is
//       what hides it); Ping rounded at any range (its wave, 46 m across, is seen far and wide);
//       a device the team is shown (turret, bulkhead, unburied mine) exactly, since its own entry
//       says where it is anyway;
//     - damage: as above, except a hit the team landed (its shot already ended there): exact;
//     - moduleDestroyed: as above, except a module the team broke (the team's hit on that robot
//       is in the same tick): exact, so the shooter's break feedback stays;
//     - veilEnded, robotRepaired: as above;
//     - jumpPadLaunch: within earshot of the pad, sent (the pad and its landing are map data)
//       with robot id NO_ROBOT, so it does not say which robot; else not sent;
//     - pickupTaken: sent at any range (the pick-up list shows the spot empty anyway), robot id
//       NO_ROBOT (the client then draws the sparks at the spot, not on the parked robot);
//     - statusApplied: never sent (the client draws it on the robot, which it does not have);
//     - its fire (shot, cone, launches, beams): sent; firing ends Veil, so it is not hidden then.
//    A buried enemy mine taking damage (deviceDamaged) is sent only when the team did it; its
//    blast and its end (mineTriggered, deviceExpired) are sent, since it is gone. Its arming
//    (mineArmed) is sent too: a mine is in every team's snapshot for its arming time (1.5 s)
//    before it buries itself, so where it lies was known a moment before; parking it hides it
//    from a client that was not watching then (a late joiner, a rejoin) and from the snapshots.
//    What an honest client of the team gives up: the small effects drawn at such events (hit
//    sparks, a module burst, repair stars) of a far veiled enemy sit up to 2.8 m off within
//    earshot and are not drawn beyond it, where they would be small specks if seen at all.
//
// Not covered (left by issue #131): line-of-sight culling of robots that are not veiled. With
// the camera free to swing anywhere on a 10–13.5 m boom round P0 in one frame, a ray test cannot
// rule out pop-in (only a conservative baked visibility table could), and everything within
// 45 m stays for its sound anyway; scripts/cull-yield.ts measures how much such culling could
// hide. Other devices of a hidden robot (turrets, walls) are sent as before: the client draws
// them for everyone.

import type { TickEvents } from '../shared/net/protocol';
import type { RobotId, Team, Vec3 } from '../shared/types';
import type { SimEvent } from './events';
import type { RobotSnapshot } from './Robot';
import type { WorldSnapshot } from './World';

/** Veiled enemies farther than this (m, ground plane) from every robot of a team are hidden from it. */
export const VEIL_HIDE_DISTANCE = 45;
/** Where a hidden robot is said to be: under every map. */
export const HIDDEN_POS: Readonly<Vec3> = [0, -1000, 0];

/** The robots `viewer` is not told the position of, in snapshot order (see the rule above). */
export function hiddenFrom(s: WorldSnapshot, viewer: Team | null, teams: ReadonlyMap<RobotId, Team>): RobotId[] {
  const own = viewer === null ? [] : s.robots.filter((r) => teams.get(r.id) === viewer);
  const out: RobotId[] = [];
  if (viewer !== null && !own.some((m) => m.alive)) return out;
  if (own.some((m) => m.effects.ping > 0)) return out;
  let carriers: Set<RobotId | null> | null = null;
  for (const r of s.robots) {
    if (!r.alive || r.effects.veil <= 0 || (viewer !== null && teams.get(r.id) === viewer)) continue;
    carriers ??= new Set(s.mode.objectives.map((o) => o.carrierId));
    if (carriers.has(r.id) || audibleGun(r)) continue;
    let near = false;
    for (const m of own) {
      if (Math.hypot(m.pos[0] - r.pos[0], m.pos[2] - r.pos[2]) <= VEIL_HIDE_DISTANCE) {
        near = true;
        break;
      }
    }
    if (!near) out.push(r.id);
  }
  return out;
}

/** A weapon still spinning (spin-down whirr) or beaming: Sfx plays those loops up to 80 m away, at any range from the team. */
function audibleGun(r: RobotSnapshot): boolean {
  return r.weapons.some((w) => !!w && (w.spin > 0 || w.beamOn));
}

/** A hidden robot's entry: everything but where it is and how it moves or aims (terrain, sprint and jump pads included). */
function hiddenEntry(r: RobotSnapshot): RobotSnapshot {
  return { ...r, hidden: true, pos: [...HIDDEN_POS] as Vec3, vel: [0, 0, 0], chassisYaw: 0, upperYaw: 0, aimYaw: 0, aimPitch: 0, grounded: true, sprinting: false, terrainSlow: 0, launch: null, padCooldown: 0 };
}

/** What a team is not told the position of: robots (hiddenFrom) and devices (buriedFrom), in snapshot order. */
export interface Concealed {
  robots: readonly RobotId[];
  devices: readonly number[];
}

/**
 * Issue #131: the enemy mines `viewer` is not told the position of: every mine of the other team
 * once buried (mine.ts `data.buried`; the client already hides those, deviceView.ts). A client
 * with no team gets no buried mine's position.
 */
export function buriedFrom(s: WorldSnapshot, viewer: Team | null): number[] {
  const out: number[] = [];
  for (const d of s.devices) if (d.data['buried'] === true && d.team !== viewer) out.push(d.id);
  return out;
}

/** Everything `viewer`'s clients are not told the position of (see the rules above). */
export function concealedFrom(s: WorldSnapshot, viewer: Team | null, teams: ReadonlyMap<RobotId, Team>): Concealed {
  return { robots: hiddenFrom(s, viewer, teams), devices: buriedFrom(s, viewer) };
}

/** A key that is equal for two Concealed sets exactly when they hide the same things. */
export function concealedKey(c: Concealed): string {
  return `${c.robots.join(',')}|${c.devices.join(',')}`;
}

/**
 * `s` as a client is sent it with the robots and devices in `c` hidden: no RNG state. Shares every
 * unchanged subtree with `s` (it is only read: diffed and stringified), never mutates it. A
 * concealed device keeps its entry (index-stable for the deltas; hit points and age still
 * update) with the parking spot for its position.
 */
export function redact(s: WorldSnapshot, c: Concealed): WorldSnapshot {
  const { rng: _rng, ...rest } = s;
  const out: WorldSnapshot = rest;
  if (c.robots.length) {
    const h = new Set(c.robots);
    out.robots = s.robots.map((r) => (h.has(r.id) ? hiddenEntry(r) : r));
  }
  if (c.devices.length) {
    const h = new Set(c.devices);
    out.devices = s.devices.map((d) => (h.has(d.id) ? { ...d, pos: [...HIDDEN_POS] as Vec3, yaw: 0 } : d));
  }
  return out;
}

/** The robot id an event about a hidden robot carries when it must not say which robot: no robot has it (ids start at 1). */
export const NO_ROBOT: RobotId = 0;
/** Event positions about something concealed are sent at most this far (m, ground plane) from every robot of the team. */
export const EARSHOT = 100;
/** Grid (m) such event positions are rounded to on the ground plane within earshot. */
export const EVENT_GRID = 4;

/**
 * Issue #131: `ticks` as `viewer`'s clients are sent them, given what they are not told of (`c`,
 * from `s`, the true state). The very same array when nothing changes, so views that agree share
 * one string. See the rules in the file comment.
 */
export function eventsFor(ticks: readonly TickEvents[], s: WorldSnapshot, viewer: Team | null, teams: ReadonlyMap<RobotId, Team>, c: Concealed): readonly TickEvents[] {
  if (!c.robots.length && !c.devices.length) return ticks;
  const buried = new Set(c.devices);
  const shown = new Set<number>();
  for (const d of s.devices) if (!buried.has(d.id)) shown.add(d.id);
  const ears = s.robots.filter((r) => viewer !== null && teams.get(r.id) === viewer).map((r) => r.pos);
  const ctx: EventContext = { hidden: new Set(c.robots), buried, shown, ears, viewer, teams, hitByTeam: new Set() };
  let out: TickEvents[] | null = null;
  for (let i = 0; i < ticks.length; i++) {
    const [tick, list] = ticks[i]!;
    // a module breaks in the tick of the hit that broke it
    ctx.hitByTeam.clear();
    for (const raw of list) {
      const e = raw as SimEvent;
      if (e.type === 'damage' && ctx.hidden.has(e.targetId) && byTeam(e.sourceId, ctx)) ctx.hitByTeam.add(e.targetId);
    }
    let kept: unknown[] | null = null;
    for (let j = 0; j < list.length; j++) {
      const e = list[j] as SimEvent;
      const v = eventFor(e, ctx);
      if (v === e && !kept) continue;
      kept ??= list.slice(0, j);
      if (v) kept.push(v);
    }
    if (!kept && !out) continue;
    out ??= ticks.slice(0, i);
    if (!kept) out.push(ticks[i]!);
    else if (kept.length) out.push([tick, kept]);
  }
  return out ?? ticks;
}

interface EventContext {
  hidden: ReadonlySet<RobotId>;
  buried: ReadonlySet<number>;
  /** Devices the team is sent with their position. */
  shown: ReadonlySet<number>;
  /** Where the team listens from: its robots, wrecks included. */
  ears: readonly Vec3[];
  viewer: Team | null;
  teams: ReadonlyMap<RobotId, Team>;
  /** Hidden robots the team hit in the tick being cut. */
  hitByTeam: Set<RobotId>;
}

/** One event for the team: itself, a copy with its position rounded or its robot left out, or null (not sent). */
function eventFor(e: SimEvent, ctx: EventContext): SimEvent | null {
  switch (e.type) {
    case 'deviceUsed':
      if (!ctx.hidden.has(e.robotId) || e.deviceId === 'veil' || (e.entityId !== null && ctx.shown.has(e.entityId))) return e;
      return e.deviceId === 'ping' ? rounded(e) : heard(e, ctx);
    case 'statusApplied':
      return ctx.hidden.has(e.robotId) ? null : e;
    case 'damage':
      return !ctx.hidden.has(e.targetId) || byTeam(e.sourceId, ctx) ? e : heard(e, ctx);
    case 'moduleDestroyed':
      return !ctx.hidden.has(e.robotId) || ctx.hitByTeam.has(e.robotId) ? e : heard(e, ctx);
    case 'veilEnded':
    case 'robotRepaired':
      return ctx.hidden.has(e.robotId) ? heard(e, ctx) : e;
    case 'jumpPadLaunch':
      if (!ctx.hidden.has(e.robotId)) return e;
      return inEarshot(e.from, ctx) ? { ...e, robotId: NO_ROBOT } : null;
    case 'pickupTaken':
      return ctx.hidden.has(e.robotId) ? { ...e, robotId: NO_ROBOT } : e;
    case 'deviceDamaged':
      return !ctx.buried.has(e.entityId) || byTeam(e.sourceId, ctx) ? e : null;
    // Issue #81: who stands on the hold point, without a hidden enemy (the counts in the mode state stay).
    case 'holdSecond':
      return e.red.some((id) => ctx.hidden.has(id)) || e.blue.some((id) => ctx.hidden.has(id)) ? { ...e, red: e.red.filter((id) => !ctx.hidden.has(id)), blue: e.blue.filter((id) => !ctx.hidden.has(id)) } : e;
    case 'holdPoint':
      return e.robots.some((id) => ctx.hidden.has(id)) ? { ...e, robots: e.robots.filter((id) => !ctx.hidden.has(id)) } : e;
    default:
      return e;
  }
}

/** The robot `id` is on the team being cut for. */
function byTeam(id: RobotId | null, ctx: EventContext): boolean {
  return id !== null && ctx.teams.get(id) === ctx.viewer;
}

function inEarshot(p: Vec3, ctx: EventContext): boolean {
  return ctx.ears.some((m) => Math.hypot(m[0] - p[0], m[2] - p[2]) <= EARSHOT);
}

/** `e` with its position rounded to the grid when the team could hear it, else null. */
function heard<E extends SimEvent & { pos: Vec3 }>(e: E, ctx: EventContext): E | null {
  return inEarshot(e.pos, ctx) ? rounded(e) : null;
}

/** `e` with its position rounded to the grid on the ground plane. */
function rounded<E extends SimEvent & { pos: Vec3 }>(e: E): E {
  const p = e.pos;
  return { ...e, pos: [Math.round(p[0] / EVENT_GRID) * EVENT_GRID, p[1], Math.round(p[2] / EVENT_GRID) * EVENT_GRID] };
}

/** The world as `viewer`'s clients get it (null: a client with no team). */
export function netView(s: WorldSnapshot, viewer: Team | null, teams: ReadonlyMap<RobotId, Team>): WorldSnapshot {
  return redact(s, concealedFrom(s, viewer, teams));
}
