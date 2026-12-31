// King of the Yard (mode `hold`). One point in the middle of the map (MapDef.holdPoint). It
// opens HOLD_OPEN_DELAY s after the start whistle. A living robot is ON the point when its
// ground point is within the radius of the centre and within 2.6 m of its height (`near`).
// The team with more robots on it HOLDS it and gains HOLD_RATE points per second (real
// seconds, accumulated); equal numbers (at least one each) = contested, nobody = empty: nobody
// gains. Points never go down. First to HOLD_GOAL wins ('objective'); eliminating the enemy
// team also wins; when the clock runs out the team with more whole points wins ('time'), equal
// = draw. Nothing may be deployed within the radius + HOLD_NO_DEPLOY_MARGIN (canDeployAt).
//
// State (plain JSON, carried by snapshots):
// - objectives[0]: id 'hold', kind 'hold', pos = the centre (ground point), radius, team = the
//   holder or null, state 'locked' | 'empty' | 'held' | 'contested', timer = seconds until it
//   opens while locked (else null), progress = the holder's points / goal (0..1), else 0.
// - objectiveScore: whole points per team; objectiveGoal: HOLD_GOAL.
// - extra.points: exact points per team (seconds held, fractional).
// - extra.onPoint: living robots of each team on the point now.
// - extra.clock: seconds since the point opened (issue #81: a `holdSecond` event at each whole
//   second names the robots on the point, and a `holdPoint` event each whole point the holders on
//   it, so each robot's own point time, points and captures can be tallied).
// - extra.said / extra.since / extra.warned: announcement bookkeeping (the last announced
//   state, when the current state began, the "N to go" thresholds already announced).

import type { MapDef } from '../../shared/maps/types';
import type { RobotId, Team, Vec3 } from '../../shared/types';
import { otherTeam } from '../../shared/types';
import { perchOnSide } from '../ai/perches';
import { findRoute } from '../nav/astar';
import type { Robot } from '../Robot';
import type { World } from '../World';
import { assignRoles, makeObjective, MAX_DY, near, RoleCache, type RoleWant } from './objectives';
import { BaseMode, type BotTask, type Objective } from './types';

// ---- rules (version 1): every number in one place ----------------------------------------
/** Seconds after the start whistle before the point opens. */
export const HOLD_OPEN_DELAY = 12;
/** Points to win. */
export const HOLD_GOAL = 60;
/** Points per second while a team holds the point. */
export const HOLD_RATE = 1;
/** No devices within the radius plus this, metres. */
export const HOLD_NO_DEPLOY_MARGIN = 1;
/** "N points to go" announcements, per team, each once. */
export const HOLD_WARN_AT = [30, 10] as const;
/** A new point state must last this long (s) before it is announced: no spam at the edge. */
export const HOLD_MESSAGE_SETTLE = 1;
/** Rounding slack for accumulated seconds (60 × 1/60 s is not exactly 1 in floating point). */
const EPS = 1e-6;

// ---- bots (BotTask roles through the greedy assignment; no new AI machinery) -------------
/** Holders spread over spots on a ring at this fraction of the radius... */
const BOT_RING = 0.6;
/** ...this many, over an arc of ± this (radians) round the bearing of the team's spawns. */
const BOT_RING_SPOTS = 5;
const BOT_RING_HALF_ARC = Math.PI / 2;
/** A holder's arrival radius at its spot (it patrols within about 0.8 of this; a defender's leash is this + 2 m). */
const BOT_SPOT_RADIUS = 2;
/** Overlook: perches within this ground distance of the centre and at least BOT_OVERLOOK_RISE above it. */
const BOT_OVERLOOK_RANGE = 50;
const BOT_OVERLOOK_RISE = 3;
/** Overlookers by team size alive: 5 → 2, 4 → 1, fewer → none. */
const BOT_OVERLOOKERS: Record<number, number> = { 5: 2, 4: 1 };
/** The most overlookers a team sends at once (with five alive). */
export const HOLD_OVERLOOKERS_MAX = Math.max(...Object.values(BOT_OVERLOOKERS));
/** Everyone onto the point when the team needs this many points or fewer... */
const BOT_FINISH_POINTS = 10;
/** ...or the enemy does... */
const BOT_DENY_POINTS = 15;
/** ...or in the last seconds of the match while not ahead. */
const BOT_LATE_SECONDS = 40;
/** Once outnumbered on the point, the overlookers come down for this long. */
const BOT_DOWN_SECONDS = 5;

export type HoldState = 'locked' | 'empty' | 'held' | 'contested';
type PerTeam = Record<Team, number>;

/** Whether a map can run King of the Yard: it declares a hold point. */
export function mapHasHoldPoint(map: Pick<MapDef, 'holdPoint'>): boolean {
  return !!map.holdPoint && map.holdPoint.radius > 0;
}

/**
 * The perches a team's overlookers may take over the hold point centred at `c`, nearest the point
 * first: within BOT_OVERLOOK_RANGE (ground distance) of it, at least BOT_OVERLOOK_RISE above it,
 * and on the team's side or in the middle band (ai/perches.ts). The mode keeps those it can reach.
 */
export function holdOverlookPerches(c: Readonly<Vec3>, perches: readonly Vec3[] | undefined, team: Team): Vec3[] {
  const flat = (p: Readonly<Vec3>): number => Math.hypot(p[0] - c[0], p[2] - c[2]);
  return (perches ?? [])
    .filter((p) => flat(p) <= BOT_OVERLOOK_RANGE && p[1] - c[1] >= BOT_OVERLOOK_RISE && perchOnSide(p, team))
    .sort((a, b) => flat(a) - flat(b));
}

export class HoldMode extends BaseMode {
  readonly id = 'hold';
  readonly name = 'King of the Yard';
  // Bot helpers: derived from the map and the live robots, not part of the snapshot.
  private roles = new RoleCache();
  private spots: Partial<Record<Team, Vec3[]>> = {};
  private overlook: Partial<Record<Team, Vec3[]>> = {};
  private downUntil: Record<Team, number> = { red: -1, blue: -1 };
  private spotOf = new Map<RobotId, number>();
  private perchOf = new Map<RobotId, number>();

  constructor() {
    super('hold');
    this.state.objectiveGoal = HOLD_GOAL;
  }

  override init(world: World): void {
    super.init(world);
    const hp = world.map.holdPoint;
    if (!hp || !mapHasHoldPoint(world.map)) throw new Error(`King of the Yard needs a map with a hold point; map "${world.map.id}" has none`);
    const s = this.state;
    const o = makeObjective('hold', 'hold', null, hp.pos, 'The point', 'locked');
    o.radius = hp.radius;
    o.timer = HOLD_OPEN_DELAY;
    s.objectives = [o];
    s.extra['points'] = { red: 0, blue: 0 };
    s.extra['onPoint'] = { red: 0, blue: 0 };
    s.extra['clock'] = 0;
    s.extra['said'] = 'locked';
    s.extra['since'] = 0;
    s.extra['warned'] = { red: [], blue: [] };
  }

  point(): Objective {
    return this.state.objectives[0]!;
  }

  /** Exact points per team. */
  points(): PerTeam {
    return this.state.extra['points'] as PerTeam;
  }

  /** Living robots of each team on the point. */
  countOnPoint(world: World, ids = this.robotsOnPoint(world)): PerTeam {
    return { red: ids.red.length, blue: ids.blue.length };
  }

  /** Ids of the living robots of each team on the point. */
  robotsOnPoint(world: World): Record<Team, RobotId[]> {
    const o = this.point();
    const ids: Record<Team, RobotId[]> = { red: [], blue: [] };
    for (const r of world.robots) if (r.alive && near(r, o.pos, o.radius ?? 0)) ids[r.team].push(r.id);
    return ids;
  }

  /** No devices within the radius + HOLD_NO_DEPLOY_MARGIN of the centre, at the point's level. */
  blocksDeploy(_world: World, pos: Vec3): boolean {
    const o = this.point();
    return Math.hypot(pos[0] - o.pos[0], pos[2] - o.pos[2]) <= (o.radius ?? 0) + HOLD_NO_DEPLOY_MARGIN && Math.abs(pos[1] - o.pos[1]) < MAX_DY;
  }

  protected override tickActive(world: World, dt: number): void {
    const s = this.state;
    const o = this.point();
    const ids = this.robotsOnPoint(world);
    const on = this.countOnPoint(world, ids);
    s.extra['onPoint'] = { ...on };
    if (o.state === 'locked') {
      const left = HOLD_OPEN_DELAY - (this.matchTime - s.timer);
      if (left > EPS) {
        o.timer = left;
        this.endChecks(world);
        return;
      }
      o.timer = null;
      o.state = 'empty';
      s.extra['said'] = 'empty';
      s.extra['since'] = world.time;
      this.announce(world, 'The point is open', null);
    }
    const holder: Team | null = on.red > on.blue ? 'red' : on.blue > on.red ? 'blue' : null;
    const next: HoldState = holder ? 'held' : on.red > 0 ? 'contested' : 'empty';
    if (next !== o.state || holder !== o.team) s.extra['since'] = world.time;
    o.state = next;
    o.team = holder;
    const pts = this.points();
    if (holder) {
      const before = s.objectiveScore[holder];
      pts[holder] += HOLD_RATE * dt;
      s.objectiveScore[holder] = Math.floor(pts[holder] + EPS);
      // Issue #81: each whole point, credited to the holder's robots on the point.
      if (s.objectiveScore[holder] > before) world.emit({ type: 'holdPoint', team: holder, robots: ids[holder], points: s.objectiveScore[holder] - before });
    }
    o.progress = holder ? Math.min(1, (pts[holder] + EPS) / HOLD_GOAL) : 0;
    const clock = typeof s.extra['clock'] === 'number' ? s.extra['clock'] : 0;
    s.extra['clock'] = clock + dt;
    if (Math.floor(clock + dt + EPS) > Math.floor(clock + EPS)) world.emit({ type: 'holdSecond', holder, red: ids.red, blue: ids.blue });
    this.announceState(world);
    if (holder) this.announceToGo(world, holder);
    if (holder && pts[holder] + EPS >= HOLD_GOAL) {
      this.end(world, holder, 'objective');
      return;
    }
    this.endChecks(world);
  }

  /** Elimination, then the clock: more whole points wins, equal = draw. */
  private endChecks(world: World): void {
    if (this.checkElimination(world)) return;
    if (this.state.timer > 0) return;
    const sc = this.state.objectiveScore;
    this.end(world, sc.red > sc.blue ? 'red' : sc.blue > sc.red ? 'blue' : 'draw', 'time');
  }

  /** One banner per change of the point's state, once the new state has settled. */
  private announceState(world: World): void {
    const s = this.state;
    const o = this.point();
    const key = o.state === 'held' ? `held:${o.team}` : o.state;
    const said = s.extra['said'] as string;
    if (key === said || world.time - (s.extra['since'] as number) + EPS < HOLD_MESSAGE_SETTLE) return;
    s.extra['said'] = key;
    if (o.state === 'held') this.announce(world, 'Point taken', o.team);
    else if (o.state === 'contested') this.announce(world, 'Point contested', null);
    else if (said.startsWith('held:')) this.announce(world, 'Point lost', said.slice(5) as Team);
    else this.announce(world, 'Point empty', null);
  }

  private announceToGo(world: World, team: Team): void {
    const warned = (this.state.extra['warned'] as Record<Team, number[]>)[team];
    const left = HOLD_GOAL - this.state.objectiveScore[team];
    for (const n of HOLD_WARN_AT) {
      if (left <= n && left > 0 && !warned.includes(n)) {
        warned.push(n);
        this.announce(world, `${n} points to go`, team);
      }
    }
  }

  // ---- bots --------------------------------------------------------------------------------
  // Existing roles through the greedy assignment. Holders (most of the team) each have a spot
  // on the rim of the circle facing their own side: as 'attacker's they return to it whenever
  // they are not fighting and fight what they see from round it (with cover), so the point
  // stays theirs without a point-blank brawl. With 4 or 5 alive, one or two 'guard' a perch
  // (MapDef.perches) overlooking the point, and come down for BOT_DOWN_SECONDS whenever the
  // team is outnumbered on it. When either team needs only a few more points (or in the last
  // seconds while not ahead) everyone alive goes onto the point and stays there as leashed
  // 'defender's. (Leashed defenders throughout made every match a brawl on the point that
  // ended by elimination in about 1:10, measured over 16 bot matches.)

  botObjective(world: World, robot: Robot): Vec3 | null {
    return this.botTask(world, robot).pos;
  }

  botTask(world: World, robot: Robot): BotTask {
    const map = this.roles.get(world, robot.team, () => this.assign(world, robot.team));
    return map.get(robot.id) ?? { role: 'fighter', pos: null };
  }

  /**
   * Floor spots inside the circle for a team's holders: a ring at BOT_RING of the radius, on the
   * half of the circle that faces the team's spawns (the teams hold opposite rims, spread out,
   * not stacked in the middle); walkable at the point's level and off pads and lifts.
   */
  private holdSpots(world: World, team: Team): Vec3[] {
    const cached = this.spots[team];
    if (cached) return cached;
    const o = this.point();
    const R = o.radius ?? 0;
    const g = world.nav;
    const sp = world.map.spawns[team];
    const home = Math.atan2(sp.reduce((a, p) => a + p[0], 0) / sp.length - o.pos[0], sp.reduce((a, p) => a + p[2], 0) / sp.length - o.pos[2]);
    const ok = (p: Vec3): boolean => {
      const [i, j] = g.cellOf(p[0], p[2]);
      const k = g.nodeNear(i, j, o.pos[1], 1);
      return k >= 0 && !g.traversalCell[k];
    };
    const ring = (half: number): Vec3[] => {
      const out: Vec3[] = [];
      for (let i = 0; i < BOT_RING_SPOTS; i++) {
        const a = home + (i / (BOT_RING_SPOTS - 1) - 0.5) * 2 * half;
        out.push([o.pos[0] + Math.sin(a) * R * BOT_RING, o.pos[1], o.pos[2] + Math.cos(a) * R * BOT_RING]);
      }
      return out.filter(ok);
    };
    let spots = ring(BOT_RING_HALF_ARC);
    if (spots.length < 3) spots = ring(Math.PI * 0.95);
    if (spots.length === 0) spots = [[...o.pos] as Vec3];
    this.spots[team] = spots;
    return spots;
  }

  /** Perches overlooking the point that a team can reach, nearest the point first (holdOverlookPerches). */
  private overlookSpots(world: World, team: Team): Vec3[] {
    const cached = this.overlook[team];
    if (cached) return cached;
    const o = this.point();
    const from = world.map.spawns[team][0]!;
    const spots = holdOverlookPerches(o.pos, world.map.perches, team).filter((p) => !!findRoute(world.nav, from, p, { links: true }));
    this.overlook[team] = spots;
    return spots;
  }

  private assign(world: World, team: Team): Map<RobotId, BotTask> {
    const s = this.state;
    const o = this.point();
    const enemy = otherTeam(team);
    const all = world.aliveRobots(team);
    const n = all.length;
    const pts = this.points();
    const on = s.extra['onPoint'] as PerTeam;
    const open = o.state !== 'locked';
    const outnumbered = open && on[enemy] > on[team];
    if (outnumbered) this.downUntil[team] = world.time + BOT_DOWN_SECONDS;
    // Close to the end (either team near the goal, or the last seconds while not ahead): all
    // onto the point and stay there (leashed defenders). Otherwise the holders keep the point as
    // attackers anchored on their spots — they fight what they see from round it, with cover,
    // and come back to it — and one or two guard perches until the team is outnumbered on it.
    const endgame =
      HOLD_GOAL - pts[team] <= BOT_FINISH_POINTS ||
      HOLD_GOAL - pts[enemy] <= BOT_DENY_POINTS ||
      (s.phase === 'active' && s.timer < BOT_LATE_SECONDS && s.objectiveScore[team] <= s.objectiveScore[enemy]);
    const guards = endgame || world.time < this.downUntil[team] ? 0 : (BOT_OVERLOOKERS[n] ?? 0);
    // Overlookers keep their perch while they live and are wanted; a free perch goes to the robot nearest it.
    const out = new Map<RobotId, BotTask>();
    const pool = [...all].sort((a, b) => a.id - b.id);
    const wants: RoleWant[] = [];
    this.overlookSpots(world, team)
      .slice(0, guards)
      .forEach((p, i) => {
        const task: BotTask = { role: 'guard', pos: [...p] as Vec3, radius: 1.5 };
        const k = pool.findIndex((r) => this.perchOf.get(r.id) === i);
        if (k >= 0) out.set(pool.splice(k, 1)[0]!.id, task);
        else wants.push({ count: 1, near: p, task });
      });
    // Holders: each keeps its spot, or takes the nearest free one (by id order; spots are shared when there are more holders than spots).
    const spots = this.holdSpots(world, team);
    const taken = new Map<number, number>();
    const nearestFree = (r: Robot): number => {
      let bi = 0;
      let bd = Infinity;
      spots.forEach((p, i) => {
        const d = Math.hypot(r.pos[0] - p[0], r.pos[2] - p[2]) + (taken.get(i) ?? 0) * 1000;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      return bi;
    };
    const holder = (role: 'defender' | 'attacker') => (r: Robot): BotTask => {
      // A holder keeps its spot while nobody else has taken it this tick (stable, no shuffling).
      const kept = this.spotOf.get(r.id);
      const bi = kept !== undefined && kept < spots.length && !taken.has(kept) ? kept : nearestFree(r);
      taken.set(bi, (taken.get(bi) ?? 0) + 1);
      this.spotOf.set(r.id, bi);
      return { role, pos: [...spots[bi]!] as Vec3, radius: BOT_SPOT_RADIUS };
    };
    for (const [id, t] of assignRoles(pool, wants, holder(endgame ? 'defender' : 'attacker'))) out.set(id, t);
    const perches = this.overlookSpots(world, team);
    for (const r of all) {
      const t = out.get(r.id);
      const i = t?.role === 'guard' ? perches.findIndex((p) => p === t.pos || (p[0] === t.pos![0] && p[1] === t.pos![1] && p[2] === t.pos![2])) : -1;
      if (i >= 0) this.perchOf.set(r.id, i);
      else this.perchOf.delete(r.id);
    }
    return out;
  }
}
