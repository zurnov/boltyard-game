// Measurements of a map's hold point (MapDef.holdPoint, King of the Yard) on the nav grid:
// how much of the circle is floor at the point's level, what lies inside it (hazards, slow
// ground, pads, lifts), how fast each team gets there, and whether each team has two different
// ways in. Pure: NavGrid + MapDef + A* only (tests and tools; the sim never calls it).

import type { MapDef } from '../../shared/maps/types';
import type { Team, Vec3 } from '../../shared/types';
import { findNodePath } from './astar';
import type { NavGrid } from './grid';
import { fastestFrom, liftRule, travelTime, type TravelOptions } from './measure';

/** A floor node counts as "at the point's level" within this height of the centre. */
export const HOLD_LEVEL_TOL = 1;
/** Height window of a robot on the point (modes/objectives `near`). */
const ON_DY = 2.6;
/** The second way in must enter at least this far round the circle from the first. */
export const HOLD_WAYS_MIN_DEG = 90;
/** Margin added to the blocked half-circle when searching for the second way (cell rounding). */
const BLOCK_MARGIN_DEG = 8;
const DEFAULT_SPEED = 9;
/** The second way may not use the first way's last this-many metres before the circle... */
const APPROACH_LEN = 20;
/** ...nor any floor within this many cells of it. */
const APPROACH_TUBE = 4;

export interface HoldWay {
  /** Bearing (degrees, atan2(dx, dz)) from the centre to where the route enters the circle. */
  bearing: number;
  entry: Vec3;
  /** Seconds at `speed` along the route (first way: travelTime; second: node path length / speed). */
  time: number;
}

export interface HoldPointReport {
  /** Walkable floor at the centre's column within 0.3 m of the declared height. */
  centreOnFloor: boolean;
  /** Share of the 1 m cells inside the circle that have walkable floor at the point's level. */
  floorShare: number;
  cells: number;
  /** Cells inside the circle (at the point's level) that are hazard / slow / pad or lift footprint. */
  hazardCells: number;
  slowCells: number;
  traversalCells: number;
  /** Jump pads, pad landings and lifts inside the circle (descriptions). */
  traversal: string[];
  /** Spawns with no route (ramps and drops only) to the centre. */
  unreachable: Vec3[];
  /** Fastest spawn → centre per team, seconds at `speed`, ramps and drops only, lifts in the worst case unless opts.lifts says 'down' (nav/measure.ts liftRule). */
  arrival: Record<Team, number | null>;
  /** The same with every lift at its bottom stop: quicker than `arrival` when a team's fastest way in depends on a lift's phase. */
  arrivalLiftsDown: Record<Team, number | null>;
  /** Each team's fastest way in, and its best other way in: entering at least HOLD_WAYS_MIN_DEG round the circle from the first and not using the first's last APPROACH_LEN m. */
  ways: Record<Team, { first: HoldWay | null; second: HoldWay | null; gap: number | null }>;
}

const bearingOf = (c: Vec3, p: Vec3): number => (Math.atan2(p[0] - c[0], p[2] - c[2]) * 180) / Math.PI;
const angleGap = (a: number, b: number): number => {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
};

export function holdPointReport(map: MapDef, g: NavGrid, opts: TravelOptions = {}): HoldPointReport {
  const hp = map.holdPoint;
  if (!hp) throw new Error(`holdPointReport: map ${map.id} declares no hold point`);
  const c = hp.pos;
  const R = hp.radius;
  const speed = opts.speed ?? DEFAULT_SPEED;
  const ck = g.cellIndexOf(c);
  const centreOnFloor = ck >= 0 && Math.abs(g.height[ck]! - c[1]) < 0.3;

  // Floor and contents of the circle.
  let cells = 0;
  let floor = 0;
  let hazardCells = 0;
  let slowCells = 0;
  let traversalCells = 0;
  const [i0, j0] = g.cellOf(c[0] - R, c[2] - R);
  const [i1, j1] = g.cellOf(c[0] + R, c[2] + R);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (!g.inBounds(i, j)) continue;
      const p = g.center(i, j);
      if (Math.hypot(p[0] - c[0], p[2] - c[2]) > R) continue;
      cells++;
      const k = g.nodeNear(i, j, c[1], HOLD_LEVEL_TOL, true);
      if (k >= 0) floor++;
      for (let l = 0; l < g.layers; l++) {
        const n = g.node(i, j, l);
        if (!g.exists[n] || Math.abs(g.height[n]! - c[1]) >= ON_DY) continue;
        if (g.hazard[n]) hazardCells++;
        if (g.slow[n]! > 0) slowCells++;
        if (g.traversalCell[n]) traversalCells++;
      }
    }
  }
  const inside = (p: Vec3, extra = 0): boolean => Math.hypot(p[0] - c[0], p[2] - c[2]) <= R + extra && Math.abs(p[1] - c[1]) < ON_DY;
  const traversal: string[] = [];
  (map.jumpPads ?? []).forEach((p, i) => {
    if (inside(p.pos, p.radius ?? 1.6)) traversal.push(`pad ${i}`);
    if (inside(p.target, 1)) traversal.push(`pad ${i} landing`);
  });
  (map.elevators ?? []).forEach((e, i) => {
    const half = Math.hypot(e.size[0], e.size[2]) / 2;
    if (inside(e.pos, half) || inside([e.pos[0], e.pos[1] + e.rise, e.pos[2]], half)) traversal.push(`lift ${i}`);
  });

  const unreachable: Vec3[] = [];
  for (const s of [...map.spawns.red, ...map.spawns.blue]) if (travelTime(g, s, c, { ...opts, links: false }) === null) unreachable.push(s);

  const arrival = {
    red: fastestFrom(g, map.spawns.red, c, { ...opts, links: false }),
    blue: fastestFrom(g, map.spawns.blue, c, { ...opts, links: false }),
  };
  const arrivalLiftsDown =
    opts.lifts === 'down'
      ? arrival
      : { red: fastestFrom(g, map.spawns.red, c, { ...opts, links: false, lifts: 'down' }), blue: fastestFrom(g, map.spawns.blue, c, { ...opts, links: false, lifts: 'down' }) };

  /** First node of a path inside the circle at the point's level. */
  const entryOf = (path: number[] | null): Vec3 | null => {
    if (!path) return null;
    for (const k of path) {
      const p = g.centerOf(k);
      if (inside(p)) return p;
    }
    return null;
  };
  const pathLength = (path: number[]): number => {
    let len = 0;
    for (let n = 1; n < path.length; n++) {
      const a = g.centerOf(path[n - 1]!);
      const b = g.centerOf(path[n]!);
      len += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }
    return len;
  };
  const fastestSpawn = (team: Team): Vec3 | null => {
    let best: Vec3 | null = null;
    let bt = Infinity;
    for (const s of map.spawns[team]) {
      const t = travelTime(g, s, c, { ...opts, links: false });
      if (t !== null && t < bt) {
        bt = t;
        best = s;
      }
    }
    return best;
  };
  const ways = {} as HoldPointReport['ways'];
  for (const team of ['red', 'blue'] as const) {
    const s = fastestSpawn(team);
    const out: HoldPointReport['ways'][Team] = { first: null, second: null, gap: null };
    ways[team] = out;
    if (!s) continue;
    const rideOnly = liftRule(g, s, opts);
    const path1 = findNodePath(g, s, c, { links: false, rideOnly });
    const e1 = entryOf(path1);
    if (!path1 || !e1) continue;
    out.first = { bearing: bearingOf(c, e1), entry: e1, time: travelTime(g, s, c, { ...opts, links: false })! };
    // Close the half of the circle (plus a margin) round the first entry, ring and all, and the
    // last APPROACH_LEN metres of the first route before it enters (a tube APPROACH_TUBE wide
    // each side), then look for another way to the centre: it must come in by other ground,
    // not along the same street on its other kerb.
    const blocked = new Uint8Array(g.size);
    const b1 = out.first.bearing;
    const ie = path1.findIndex((k) => inside(g.centerOf(k)));
    let run = 0;
    for (let n = ie - 1; n > 0 && run < APPROACH_LEN; n--) {
      const p = g.centerOf(path1[n]!);
      const q = g.centerOf(path1[n - 1]!);
      run += Math.hypot(p[0] - q[0], p[2] - q[2]);
      const [pi, pj] = g.cellOf(p[0], p[2]);
      for (let dj = -APPROACH_TUBE; dj <= APPROACH_TUBE; dj++) {
        for (let di = -APPROACH_TUBE; di <= APPROACH_TUBE; di++) {
          if (di * di + dj * dj > APPROACH_TUBE * APPROACH_TUBE) continue;
          const k = g.nodeNear(pi + di, pj + dj, p[1], ON_DY, false);
          if (k >= 0 && k !== path1[0]) blocked[k] = 1;
        }
      }
    }
    for (let j = j0 - 2; j <= j1 + 2; j++) {
      for (let i = i0 - 2; i <= i1 + 2; i++) {
        if (!g.inBounds(i, j)) continue;
        for (let l = 0; l < g.layers; l++) {
          const n = g.node(i, j, l);
          if (!g.exists[n]) continue;
          const p = g.centerOf(n);
          const d = Math.hypot(p[0] - c[0], p[2] - c[2]);
          if (d > R + 1.5 || d < 1.5 || Math.abs(p[1] - c[1]) >= ON_DY) continue;
          if (angleGap(bearingOf(c, p), b1) < HOLD_WAYS_MIN_DEG + BLOCK_MARGIN_DEG) blocked[n] = 1;
        }
      }
    }
    const path2 = findNodePath(g, s, c, { links: false, blocked, rideOnly, maxExpand: 200000 });
    const e2 = entryOf(path2);
    if (path2 && e2) {
      out.second = { bearing: bearingOf(c, e2), entry: e2, time: pathLength(path2) / speed };
      out.gap = angleGap(out.second.bearing, b1);
    }
  }
  return { centreOnFloor, floorShare: cells ? floor / cells : 0, cells, hazardCells, slowCells, traversalCells, traversal, unreachable, arrival, arrivalLiftsDown, ways };
}
