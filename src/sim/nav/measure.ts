// Travel measurements on the nav grid: route lengths, drive times and (for maps without
// mirror symmetry) the fairness of a map's declared contested ground, base entrances and
// mode objectives. Pure: NavGrid + MapDef + A* only (tests and tools; the sim never calls it).

import { slopeSpeedFactor } from '../../shared/maps/terrain';
import type { MapDef } from '../../shared/maps/types';
import type { Team, Vec3 } from '../../shared/types';
import { findRoute } from './astar';
import type { NavGrid } from './grid';

export interface TravelOptions {
  /** Top speed, m/s (default 9, the reference medium build). */
  speed?: number;
  /** Frame terrain stat 0..1: cancels that fraction of slow zones (default 0). */
  terrain?: number;
  /** Use jump pads and elevators (default false: ramps and drops only). */
  links?: boolean;
  /**
   * Where the lifts are (issue 148). 'worst' (default): every lift is off its bottom stop, so
   * its shaft (NavGrid.liftShaft) cannot be crossed. 'down': every lift at its bottom stop,
   * its shaft open floor (the measure before issue 148).
   */
  lifts?: 'worst' | 'down';
}

const DEFAULT_SPEED = 9;
/** Sample spacing along a route, metres (one nav cell). */
const SAMPLE = 1;

/**
 * The lift rule of a route from `from` (PathOptions.rideOnly), or undefined for lifts 'down'.
 * Worst case: a route may drive into a lift's shaft only to ride the lift, never across it. A
 * start inside a shaft (on the lowered platform) may drive off, so that shaft is left open.
 *
 * Why every shaft shut and not an average over the lift's cycle: the shaft is shut for
 * 2 × travel + dwell of every 2 × (travel + dwell) s (9 of 12 at the defaults), so shut is the
 * usual state; the cycle runs on match time, so the opening rush meets each lift at the same
 * phase every match and an average says nothing about the phase that actually happens; and a
 * route that only works while a moving platform is down is a layout fault whatever the odds.
 * Riding keeps the link's cost, which already prices in the expected wait.
 *
 * The time measured so is that of a robot that knows the shaft is shut and drives round it. A
 * robot that set off through the shaft and finds it shutting waits up to 2 × travel + dwell
 * instead (issue 147: red stood 4 s at Drydock's Customs house lift in every match, against a
 * 0.1 s detour on the grid). No static time shows that wait, so the map tests also require that
 * no race time is quicker with the lifts down (FairnessReport.liftDependent,
 * HoldPointReport.arrivalLiftsDown): then no fastest route crosses a shaft at all.
 */
export function liftRule(g: NavGrid, from: Vec3, opts: TravelOptions): Uint8Array | undefined {
  if (opts.lifts === 'down') return undefined;
  const sk = g.nearestCell(from, 6);
  if (sk < 0 || g.liftShaft[sk] !== 1) return g.liftShaft;
  // Open the start's shaft: every shaft node in a column next to one already opened (shaft nodes
  // lie only on each lift's low floor, so this stays inside the start's shaft).
  const out = g.liftShaft.slice();
  out[sk] = 0;
  const queue = [sk];
  while (queue.length > 0) {
    const [i, j] = g.ijOf(queue.pop()!);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!g.inBounds(i + di, j + dj)) continue;
        for (let l = 0; l < g.layers; l++) {
          const n = g.node(i + di, j + dj, l);
          if (out[n] !== 1) continue;
          out[n] = 0;
          queue.push(n);
        }
      }
    }
  }
  return out;
}

interface Walk {
  length: number;
  time: number;
}

/**
 * Seconds per metre of pace to drive from sample p (node a) to sample q (node b). On terrain
 * (issue #89) a robot keeps its top speed across the ground going level or down and
 * slopeSpeedFactor of it going up (the controller's slope projection), so the time is the
 * distance across divided by that. Elsewhere, as before terrain: the 3D length at full speed.
 */
function segmentTime(g: NavGrid, a: number, b: number, p: Vec3, q: Vec3, pace: number): number {
  if (g.terrain[a] !== 1 || g.terrain[b] !== 1) return Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) * pace;
  const run = Math.hypot(q[0] - p[0], q[2] - p[2]);
  return run > 1e-6 ? (run * pace) / slopeSpeedFactor((q[1] - p[1]) / run) : 0;
}

/**
 * Drives the smoothed A* route from a to b: each walking segment is sampled about every metre
 * on the floor it runs over (following climbable steps from the previous sample, else the
 * nearest node at the interpolated height), summing 3D lengths and the time at the local
 * speed (pace averaged between neighbouring samples; on terrain, segmentTime). A link step adds
 * `link.cost`.
 */
function walk(g: NavGrid, from: Vec3, to: Vec3, opts: TravelOptions): Walk | null {
  const sk = g.nearestCell(from, 6);
  const route = findRoute(g, from, to, { terrain: opts.terrain, links: opts.links, rideOnly: liftRule(g, from, opts) });
  if (sk < 0 || !route) return null;
  const speed = opts.speed ?? DEFAULT_SPEED;
  const keep = 1 - (opts.terrain ?? 0);
  const pace = (k: number): number => 1 / (speed * (1 - g.slow[k]! * keep));
  let length = 0;
  let time = 0;
  let prev = g.centerOf(sk);
  for (const step of route) {
    if (step.link) {
      length += step.link.cost;
      time += step.link.cost / speed;
      prev = step.pos;
      continue;
    }
    const a = prev;
    const b = step.pos;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / SAMPLE));
    let cur = g.nearestCell(a);
    let p: Vec3 = [a[0], g.height[cur]!, a[2]];
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      const [ci, cj] = g.cellOf(x, z);
      let k = g.levelNode(cur, ci, cj);
      if (k < 0) k = g.nearestCell([x, a[1] + (b[1] - a[1]) * t, z]);
      const q: Vec3 = [x, g.height[k]!, z];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      length += d;
      time += segmentTime(g, cur, k, p, q, (pace(cur) + pace(k)) / 2);
      cur = k;
      p = q;
    }
    prev = b;
  }
  return { length, time };
}

/** Metres of the cheapest route from a to b (3D length along the smoothed route), or null when there is none. */
export function routeLength(g: NavGrid, from: Vec3, to: Vec3, opts: TravelOptions = {}): number | null {
  return walk(g, from, to, opts)?.length ?? null;
}

/** Seconds to drive that route at `speed`; slow zones stretch the time (speed × (1 − slow × (1 − terrain))). Null when there is no route. */
export function travelTime(g: NavGrid, from: Vec3, to: Vec3, opts: TravelOptions = {}): number | null {
  return walk(g, from, to, opts)?.time ?? null;
}

/** Fastest time from any of `froms` (a team's spawns) to `to`. */
export function fastestFrom(g: NavGrid, froms: readonly Vec3[], to: Vec3, opts: TravelOptions = {}): number | null {
  let best: number | null = null;
  for (const f of froms) {
    const t = travelTime(g, f, to, opts);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}

export interface ContestRow { name: string; red: number; blue: number; /** red − blue, seconds: negative = red arrives first. */ diff: number }
export interface EntranceRow { team: Team; name: string; /** Owner's fastest spawn → entrance. */ home: number; /** Enemy's fastest spawn → entrance. */ enemy: number; /** enemy − home: how long the owners are there first. */ lead: number }
export interface ObjectiveRow { name: string; red: number; blue: number; diff: number }
/**
 * A time the lifts change: `worst` (the report's value, every shaft shut) against `down` (every
 * lift at its bottom stop). `team` is whose drive it is; on an entrance row `owner` is whose
 * entrance it is, so `team` is the owner (home) or the enemy.
 */
export type LiftDependentRow =
  | { kind: 'contested' | 'objective'; name: string; team: Team; down: number; worst: number }
  | { kind: 'entrance'; name: string; owner: Team; team: Team; down: number; worst: number };
export interface FairnessReport {
  contested: ContestRow[];
  entrances: EntranceRow[];
  objectives: ObjectiveRow[];
  /** Times more than LIFT_DEPENDENT_S longer than with the lifts down (empty when measured with the lifts down). */
  liftDependent: LiftDependentRow[];
}

/** Seconds a time must grow with the shafts shut to count as depending on the lifts. */
export const LIFT_DEPENDENT_S = 0.05;

const enemyOf = (t: Team): Team => (t === 'red' ? 'blue' : 'red');

/**
 * Measures `map.fairness` on the grid. Throws if the map declares none or a point has no route.
 * - contested: each team's fastest spawn → the point.
 * - entrances: red[0], blue[0], red[1], blue[1], … (owner vs enemy fastest spawn).
 * - objectives (fastest spawn to the first point, then point to point), red vs blue:
 *   'battery run' (enemy battery → own battery), 'bomb run' (own bomb spawn → the bomb target
 *   in the ENEMY base, i.e. `bombTargets[enemy]`), 'base to base' (enemy `bases` point).
 * - liftDependent: under the worst-case lift rule (the default), each of those times that is
 *   longer than with every lift down, i.e. depends on the lifts' phase (issue 148).
 */
export function fairnessReport(map: MapDef, g: NavGrid, opts: TravelOptions = {}): FairnessReport {
  const worst = measureFairness(map, g, opts);
  if (opts.lifts === 'down') return { ...worst, liftDependent: [] };
  const down = measureFairness(map, g, { ...opts, lifts: 'down' });
  // Every time of a report as a row, in a fixed order, its value in both `down` and `worst`.
  const times = (r: Omit<FairnessReport, 'liftDependent'>): LiftDependentRow[] => [
    ...r.contested.flatMap((c): LiftDependentRow[] => (['red', 'blue'] as const).map((team) => ({ kind: 'contested', name: c.name, team, down: c[team], worst: c[team] }))),
    ...r.entrances.flatMap((e): LiftDependentRow[] => [
      { kind: 'entrance', name: e.name, owner: e.team, team: e.team, down: e.home, worst: e.home },
      { kind: 'entrance', name: e.name, owner: e.team, team: enemyOf(e.team), down: e.enemy, worst: e.enemy },
    ]),
    ...r.objectives.flatMap((o): LiftDependentRow[] => (['red', 'blue'] as const).map((team) => ({ kind: 'objective', name: o.name, team, down: o[team], worst: o[team] }))),
  ];
  const before = times(down);
  const liftDependent = times(worst).flatMap((row, i): LiftDependentRow[] => (row.worst - before[i]!.down > LIFT_DEPENDENT_S ? [{ ...row, down: before[i]!.down }] : []));
  return { ...worst, liftDependent };
}

function measureFairness(map: MapDef, g: NavGrid, opts: TravelOptions): Omit<FairnessReport, 'liftDependent'> {
  const f = map.fairness;
  if (!f) throw new Error(`fairnessReport: map ${map.id} declares no fairness`);
  const must = (t: number | null, what: string): number => {
    if (t === null) throw new Error(`fairnessReport: map ${map.id} has no route for ${what}`);
    return t;
  };
  const fromSpawn = (team: Team, to: Vec3, what: string): number => must(fastestFrom(g, map.spawns[team], to, opts), `${team} spawn → ${what}`);
  /** Fastest spawn → points[0] → points[1] → … */
  const run = (team: Team, name: string, points: Vec3[]): number => {
    let t = fromSpawn(team, points[0]!, `${name} (1)`);
    for (let i = 1; i < points.length; i++) t += must(travelTime(g, points[i - 1]!, points[i]!, opts), `${team} ${name} (${i + 1})`);
    return t;
  };
  const row = (name: string, red: number, blue: number): ContestRow => ({ name, red, blue, diff: red - blue });

  const contested = f.contested.map((c) => row(c.name, fromSpawn('red', c.pos, c.name), fromSpawn('blue', c.pos, c.name)));

  const entrances: EntranceRow[] = [];
  const n = Math.max(f.entrances.red.length, f.entrances.blue.length);
  for (let i = 0; i < n; i++) {
    for (const team of ['red', 'blue'] as const) {
      const e = f.entrances[team][i];
      if (!e) continue;
      const home = fromSpawn(team, e.pos, e.name);
      const enemy = fromSpawn(enemyOf(team), e.pos, e.name);
      entrances.push({ team, name: e.name, home, enemy, lead: enemy - home });
    }
  }

  const objective = (name: string, points: (t: Team) => Vec3[]): ObjectiveRow => row(name, run('red', name, points('red')), run('blue', name, points('blue')));
  const objectives = [
    objective('battery run', (t) => [map.batteries[enemyOf(t)], map.batteries[t]]),
    objective('bomb run', (t) => [map.bombSpawns[t], map.bombTargets[enemyOf(t)]]),
    objective('base to base', (t) => [map.bases[enemyOf(t)]]),
  ];
  return { contested, entrances, objectives };
}
