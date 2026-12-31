// A* over the NavGrid: 8-connected, no corner cutting, one-way drops off ledges, optional
// jump-pad / elevator links, per-chassis terrain and hazard costs (hovers ignore both),
// dynamic blocked cells (props, enemy shields, raised elevators). String-pulling smoothing
// per link-free segment.
//
// Cost (issue #134): one plan is the floor of a room's worst tick, so nothing is allocated per
// node: the search reuses its arrays and heap per grid (reset through the list of nodes it
// touched), reads its moves from the grid's static move tables (NavGrid.routeTables) instead of
// stepping, and the smoother walks its lines without allocating. The routes are exactly the ones
// the plain version found (tests/routeGolden.test.ts holds it to a frozen copy): same expansion
// order, same float32 scores, same heap tie-breaks.
// That reused state is shared by every room on a map, which is safe because searches are
// synchronous and never nest; a search made asynchronous or re-entrant would need its own.

import type { Vec3 } from '../../shared/types';
import { ROUTE_DIRS, ROUTE_MOVES, type NavGrid, type NavLink } from './grid';

export interface PathOptions {
  /** Cost multiplier for hazard cells (default 8; ignored for hovers). */
  hazardCost?: number;
  /** Frame terrain stat 0..1: cancels that fraction of the slow-zone cost (default 0). */
  terrain?: number;
  /** Hovers ignore hazards and slow zones. */
  hover?: boolean;
  /** Cells that cannot be entered right now (see nav/dynamic.ts blockedCells). */
  blocked?: Uint8Array;
  /** Use jump pads / elevators (only when the sim implements them). */
  links?: boolean;
  /**
   * Nodes a route may drive into but leave only by a link, never by driving out: lift shafts
   * under the fairness measure's worst case (nav/measure.ts), where a route crosses a shaft
   * only by riding the lift. Without links these nodes are a dead end (the goal excepted).
   */
  rideOnly?: Uint8Array;
  /** Give up after expanding this many nodes. */
  maxExpand?: number;
}

/** One waypoint. A step with `link` means: drive to `link.entry`, ride it, arrive at `pos`. */
export interface PathStep {
  pos: Vec3;
  link?: NavLink;
}

/**
 * Binary min-heap of (node, priority) in typed arrays, grown by doubling and reused across
 * searches. Sifts with a hole instead of swaps but makes the same comparisons in the same order
 * as a swapping heap, so equal priorities come out in the same order.
 */
class MinHeap {
  private keys = new Int32Array(1024);
  private pri = new Float64Array(1024);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  push(k: number, p: number): void {
    if (this.size === this.keys.length) {
      const keys = new Int32Array(this.size * 2);
      const pri = new Float64Array(this.size * 2);
      keys.set(this.keys);
      pri.set(this.pri);
      this.keys = keys;
      this.pri = pri;
    }
    const keys = this.keys;
    const pri = this.pri;
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (pri[parent]! <= p) break;
      keys[i] = keys[parent]!;
      pri[i] = pri[parent]!;
      i = parent;
    }
    keys[i] = k;
    pri[i] = p;
  }

  pop(): number {
    const keys = this.keys;
    const pri = this.pri;
    const top = keys[0]!;
    const n = --this.size;
    if (n > 0) {
      const lastK = keys[n]!;
      const lastP = pri[n]!;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        let mp = lastP;
        if (l < n && pri[l]! < mp) {
          m = l;
          mp = pri[l]!;
        }
        if (r < n && pri[r]! < mp) m = r;
        if (m === i) break;
        keys[i] = keys[m]!;
        pri[i] = pri[m]!;
        i = m;
      }
      keys[i] = lastK;
      pri[i] = lastP;
    }
    return top;
  }
}

/** Cost multiplier for walking across a jump pad / elevator footprint. */
export const TRAVERSAL_WALK_COST = 6;

/** Movement cost multiplier of entering cell k for these options. */
export function cellCost(g: NavGrid, k: number, opts: PathOptions): number {
  return entryCost(g, k, !!opts.hover, opts.hazardCost ?? 8, 1 - (opts.terrain ?? 0));
}

/** cellCost with the options already read (the search reads them once, not per node). */
function entryCost(g: NavGrid, k: number, hover: boolean, hazardCost: number, terrainKeep: number): number {
  let c = g.wallCost[k]!;
  // Driving over a pad launches you and an elevator may carry you off: avoid unless intended.
  if (g.traversalCell[k]) c *= TRAVERSAL_WALK_COST;
  if (!hover) {
    if (g.hazard[k]) c *= hazardCost;
    const slow = g.slow[k]! * terrainKeep;
    if (slow > 0) c /= 1 - slow;
  }
  return c;
}

/** Base cost of each move of ROUTE_DIRS (1 straight, √2 diagonal). */
const MOVE_COST = Float64Array.from(ROUTE_DIRS, (m) => m[2]);

interface RawPath {
  cells: number[];
  /** links[i] = link used to ARRIVE at cells[i] (undefined for walking). */
  via: (NavLink | undefined)[];
}

/** Per-grid search state, reused by every search on that grid (searches never overlap). */
interface Scratch {
  gScore: Float32Array;
  came: Int32Array;
  /** Index into NavGrid.allLinks of the link used to arrive at a node, -1 for walking. */
  cameLink: Int32Array;
  closed: Uint8Array;
  /** Nodes whose entries above differ from the reset state, to reset before the next search. */
  touched: Int32Array;
  nTouched: number;
  open: MinHeap;
  /** goalWalledOff: `floodSeen[k] === floodGen` marks a node its current flood reached. */
  floodSeen: Uint32Array;
  floodGen: number;
  floodQueue: Int32Array;
}

/** Nodes a backward flood from the goal may reach before it gives up (see goalWalledOff). */
const FLOOD_BUDGET = 2048;

const scratchByGrid = new WeakMap<NavGrid, Scratch>();

function scratchFor(g: NavGrid): Scratch {
  let s = scratchByGrid.get(g);
  if (!s) {
    const n = g.size;
    s = {
      gScore: new Float32Array(n).fill(Infinity),
      came: new Int32Array(n).fill(-1),
      cameLink: new Int32Array(n).fill(-1),
      closed: new Uint8Array(n),
      // One slot per node, and one more: the start node is listed first and could be listed again.
      touched: new Int32Array(n + 1),
      nTouched: 0,
      open: new MinHeap(),
      floodSeen: new Uint32Array(n),
      floodGen: 0,
      floodQueue: new Int32Array(FLOOD_BUDGET),
    };
    scratchByGrid.set(g, s);
  }
  // Reset what the last search touched (here rather than at its end, so a search that threw
  // cannot leave stale state behind).
  for (let i = 0; i < s.nTouched; i++) {
    const k = s.touched[i]!;
    s.gScore[k] = Infinity;
    s.came[k] = -1;
    s.cameLink[k] = -1;
    s.closed[k] = 0;
  }
  s.nTouched = 0;
  s.open.clear();
  return s;
}

/**
 * Whether no route reaches tk from sk, found cheaply: a flood backwards from tk (over the moves
 * and, when links are used, the links that lead into each node; through no blocked node, as the
 * search) stops by itself, within FLOOD_BUDGET nodes, without reaching sk. Then the search could
 * only fail, after expanding everything it can reach (a goal walled in by blocked cells: a robot
 * behind a shield or on a raised lift), so this gives the same null at a fraction of the cost.
 * A goal that is open to more of the map fills the budget, and the search runs as usual.
 * Ride-only nodes are flooded like any other: that can only find more of the map open, so the
 * search still runs whenever it could succeed.
 */
function goalWalledOff(g: NavGrid, s: Scratch, sk: number, tk: number, blocked: Uint8Array | undefined, useLinks: boolean): boolean {
  if (sk === tk) return false;
  const { movePredStart, movePreds, linkPredStart, linkPreds } = g.routeTables();
  if (s.floodGen === 0xffffffff) {
    s.floodSeen.fill(0);
    s.floodGen = 0;
  }
  const gen = ++s.floodGen;
  const { floodSeen: seen, floodQueue: queue } = s;
  let head = 0;
  let tail = 0;
  seen[tk] = gen;
  queue[tail++] = tk;
  // Adds predecessor p; true when the flood is over (sk reached, or out of budget).
  const reach = (p: number): boolean => {
    if (seen[p] === gen) return false;
    if (p === sk) return true;
    if (blocked && blocked[p]) return false;
    if (tail === FLOOD_BUDGET) return true;
    seen[p] = gen;
    queue[tail++] = p;
    return false;
  };
  while (head < tail) {
    const v = queue[head++]!;
    for (let i = movePredStart[v]!, end = movePredStart[v + 1]!; i < end; i++) if (reach(movePreds[i]!)) return false;
    if (useLinks) for (let i = linkPredStart[v]!, end = linkPredStart[v + 1]!; i < end; i++) if (reach(linkPreds[i]!)) return false;
  }
  return true;
}

/** A* over nodes (layer-aware: a node is one floor of one column). */
function search(g: NavGrid, sk: number, tk: number, opts: PathOptions): RawPath | null {
  const maxExpand = opts.maxExpand ?? 30000;
  const n = g.size;
  const s = scratchFor(g);
  const { gScore, came, cameLink, closed, touched, open } = s;
  const { step, drop, climb, linkStart, linkIds } = g.routeTables();
  const blocked = opts.blocked;
  const useLinks = !!opts.links;
  const rideOnly = opts.rideOnly;
  const allLinks = g.allLinks;
  const hover = !!opts.hover;
  const hazardCost = opts.hazardCost ?? 8;
  const terrainKeep = 1 - (opts.terrain ?? 0);
  const height = g.height;
  const w = g.w;
  const cells = g.cells;
  const tc = tk % cells;
  const ti = tc % w;
  const tj = (tc - ti) / w;
  const th = height[tk]!;
  const h = (k: number): number => {
    const c = k % cells;
    const i = c % w;
    const dx = Math.abs(i - ti);
    const dz = Math.abs((c - i) / w - tj);
    // Height difference: a floor change needs at least that much ramp.
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz) + Math.abs(height[k]! - th) * 0.5;
  };
  const free = (k: number): boolean => !blocked || !blocked[k] || k === tk;
  const relax = (k: number, nk: number, c: number, link: number): void => {
    const ng = gScore[k]! + c;
    if (ng < gScore[nk]!) {
      if (came[nk] === -1) touched[s.nTouched++] = nk;
      gScore[nk] = ng;
      came[nk] = k;
      cameLink[nk] = link;
      open.push(nk, ng + h(nk));
    }
  };
  if (goalWalledOff(g, s, sk, tk, blocked, useLinks)) return null;
  gScore[sk] = 0;
  touched[s.nTouched++] = sk;
  open.push(sk, h(sk));
  let expanded = 0;
  while (open.size > 0) {
    const k = open.pop();
    if (k === tk) break;
    if (closed[k]) continue;
    closed[k] = 1;
    if (++expanded > maxExpand) return null;
    const trapped = rideOnly !== undefined && rideOnly[k] === 1;
    for (let d = 0; d < ROUTE_MOVES; d++) {
      const e = k * ROUTE_MOVES + d;
      const nk = step[e]!;
      if (nk < 0 || closed[nk] || !free(nk) || (trapped && rideOnly[nk] !== 1)) continue;
      const c = MOVE_COST[d]! * entryCost(g, nk, hover, hazardCost, terrainKeep) * (drop[e] ? 1.6 : 1);
      // uphill on terrain costs its slope (issue #89); maps without terrain have no climb table
      relax(k, nk, climb ? c * climb[e]! : c, -1);
    }
    if (useLinks) {
      for (let i = linkStart[k]!, end = linkStart[k + 1]!; i < end; i++) {
        const id = linkIds[i]!;
        const l = allLinks[id]!;
        if (!closed[l.to] && free(l.to)) relax(k, l.to, l.cost, id);
      }
    }
  }
  if (sk !== tk && came[tk] === -1) return null;
  const path: number[] = [];
  const via: (NavLink | undefined)[] = [];
  let k = tk;
  let guard = 0;
  while (k !== -1 && guard++ < n) {
    path.push(k);
    const id = cameLink[k]!;
    via.push(id >= 0 ? allLinks[id] : undefined);
    if (k === sk) break;
    k = came[k]!;
  }
  path.reverse();
  via.reverse();
  return { cells: path, via };
}

/** Raw A* path as a list of [i, j] cells from start to goal (inclusive), or null. Top floors. */
export function findCellPath(g: NavGrid, start: [number, number], goal: [number, number], opts: PathOptions = {}): [number, number][] | null {
  const s = g.nearestNode(start[0], start[1]);
  const t = g.nearestNode(goal[0], goal[1]);
  if (s < 0 || t < 0) return null;
  const p = search(g, s, t, opts);
  return p ? p.cells.map((k) => g.ijOf(k)) : null;
}

/** Raw A* path as a list of nodes between two world points (layer-aware), or null. */
export function findNodePath(g: NavGrid, from: Vec3, to: Vec3, opts: PathOptions = {}): number[] | null {
  const s = g.nearestCell(from, 6);
  const t = g.nearestCell(to, 12);
  if (s < 0 || t < 0) return null;
  return search(g, s, t, opts)?.cells ?? null;
}

/** Lateral offsets of the thick line: neighbours approximately 0.6 cells away on the same floor. */
const SIDE_X = [0.6, -0.6, 0, 0] as const;
const SIDE_Z = [0, 0, 0.6, -0.6] as const;
/** Per side offset: the column and floor last checked there (reused by gridLineClear, never reentered). */
const sideI = new Int32Array(4);
const sideJ = new Int32Array(4);
const sideFrom = new Int32Array(4);

/**
 * Whether a straight drive must not cross node k: a hazard or slow zone (when avoiding them), a
 * blocked cell, or a pad / lift footprint or a ride-only node (PathOptions.rideOnly) anywhere
 * but the drive's end column.
 */
function lineBad(g: NavGrid, k: number, atEnd: boolean, avoidHazard: boolean, blocked: Uint8Array | undefined, rideOnly: Uint8Array | undefined): boolean {
  return (avoidHazard && (g.hazard[k] === 1 || g.slow[k]! > 0)) || (!!blocked && blocked[k] === 1) || ((g.traversalCell[k] === 1 || (!!rideOnly && rideOnly[k] === 1)) && !atEnd);
}

/**
 * Whether any column gridLineClear would sample on the line from column (ai, aj) to (bi, bj)
 * (the centre and the four sides of each of its `steps` samples) has no walkable floor at all.
 * If so the line is not clear: walking the floor, gridLineClear would find no node there, at
 * that sample or sooner. Far from walls it skips samples: every column a sample checks lies
 * within 1 of its centre column, which moves at most one column per 3 samples.
 */
function hitsWall(g: NavGrid, ai: number, aj: number, bi: number, bj: number, steps: number): boolean {
  const { wallDist } = g.routeTables();
  const w = g.w;
  const solid = (i: number, j: number): boolean => i < 0 || j < 0 || i >= w || j >= g.d || wallDist[j * w + i] === 0;
  for (let s = 1; s <= steps; ) {
    const t = s / steps;
    const x = ai + (bi - ai) * t;
    const z = aj + (bj - aj) * t;
    const ci = Math.floor(x + 0.5);
    const cj = Math.floor(z + 0.5);
    const dist = ci < 0 || cj < 0 || ci >= w || cj >= g.d ? 0 : wallDist[cj * w + ci]!;
    if (dist >= 2) {
      // This sample's columns are all floor, and so are those of the next samples whose centre
      // stays within dist - 2 columns: after m samples it has moved at most floor(m / 3) + 1.
      s += dist >= 5 ? 3 * (dist - 3) - 1 : 1;
      continue;
    }
    if (solid(ci, cj)) return true;
    for (let o = 0; o < 4; o++) if (solid(Math.floor(x + 0.5 + SIDE_X[o]!), Math.floor(z + 0.5 + SIDE_Z[o]!))) return true;
    s++;
  }
  return false;
}

/**
 * Whether a robot can drive straight from node a to node b on the same floor (sampled along
 * the segment, following the floor through climbable steps only).
 *
 * Samples come three per cell, so consecutive samples mostly check the same columns from the
 * same floor; a check already passed is not repeated (the result is the same, as every check is
 * a pure function of the column and the floor it is made from).
 */
export function gridLineClear(g: NavGrid, a: number, b: number, avoidHazard: boolean, blocked?: Uint8Array, rideOnly?: Uint8Array): boolean {
  const cells = g.cells;
  const w = g.w;
  const ac = a % cells;
  const ai = ac % w;
  const aj = (ac - ai) / w;
  const bc = b % cells;
  const bi = bc % w;
  const bj = (bc - bi) / w;
  const steps = Math.ceil(Math.hypot(bi - ai, bj - aj) * 3);
  // (Only from floor: the walk never checks the start column, which a non-floor `a` could make
  // the one column without floor on an otherwise clear line.)
  if (g.walkable[a] === 1 && hitsWall(g, ai, aj, bi, bj, steps)) return false;
  let cur = a;
  let pi = ai;
  let pj = aj;
  // The centre check of the current column, once per column (and floor).
  let centreDone = false;
  sideFrom.fill(-1);
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const x = ai + (bi - ai) * t;
    const z = aj + (bj - aj) * t;
    const ci = Math.floor(x + 0.5);
    const cj = Math.floor(z + 0.5);
    if (ci !== pi || cj !== pj) {
      const nk = g.levelNode(cur, ci, cj);
      if (nk < 0) return false;
      cur = nk;
      pi = ci;
      pj = cj;
      centreDone = false;
    }
    if (!centreDone) {
      if (lineBad(g, cur, ci === bi && cj === bj, avoidHazard, blocked, rideOnly)) return false;
      centreDone = true;
    }
    for (let o = 0; o < 4; o++) {
      const oi = Math.floor(x + 0.5 + SIDE_X[o]!);
      const oj = Math.floor(z + 0.5 + SIDE_Z[o]!);
      if (oi === ci && oj === cj) continue;
      if (sideFrom[o] === cur && sideI[o] === oi && sideJ[o] === oj) continue;
      const ok = g.levelNode(cur, oi, oj);
      if (ok < 0 || lineBad(g, ok, oi === bi && oj === bj, avoidHazard, blocked, rideOnly)) return false;
      sideFrom[o] = cur;
      sideI[o] = oi;
      sideJ[o] = oj;
    }
  }
  return cur === b;
}

/** Remove intermediate nodes where a straight drive is clear. */
export function smoothPath(g: NavGrid, nodes: number[], avoidHazard = true, blocked?: Uint8Array, rideOnly?: Uint8Array): number[] {
  if (nodes.length <= 2) return nodes;
  const out: number[] = [nodes[0]!];
  let anchor = 0;
  while (anchor < nodes.length - 1) {
    let next = anchor + 1;
    for (let k = nodes.length - 1; k > anchor + 1; k--) {
      if (gridLineClear(g, nodes[anchor]!, nodes[k]!, avoidHazard, blocked, rideOnly)) {
        next = k;
        break;
      }
    }
    out.push(nodes[next]!);
    anchor = next;
  }
  return out;
}

/**
 * Route from a to b as steps (excluding the start), or null. Walking segments are smoothed;
 * a link step carries the link to ride. Start and goal snap to the nearest floor at their
 * height (so a goal under a bridge is the underpass, not the deck).
 */
export function findRoute(g: NavGrid, from: Vec3, to: Vec3, opts: PathOptions = {}): PathStep[] | null {
  const sk = g.nearestCell(from, 6);
  const tk = g.nearestCell(to, 12);
  if (sk < 0 || tk < 0) return null;
  const raw = search(g, sk, tk, opts);
  if (!raw) return null;
  const avoid = !opts.hover;
  const out: PathStep[] = [];
  let seg: number[] = [raw.cells[0]!];
  const flush = (): void => {
    for (const k of smoothPath(g, seg, avoid, opts.blocked, opts.rideOnly).slice(1)) out.push({ pos: g.centerOf(k) });
  };
  for (let n = 1; n < raw.cells.length; n++) {
    const link = raw.via[n];
    if (link) {
      flush();
      out.push({ pos: [...link.exit] as Vec3, link });
      seg = [raw.cells[n]!];
    } else {
      seg.push(raw.cells[n]!);
    }
  }
  flush();
  return out;
}

/** World-space path from a to b as waypoints (excluding the start), or null. */
export function findPath(g: NavGrid, from: Vec3, to: Vec3, opts: PathOptions = {}): Vec3[] | null {
  const r = findRoute(g, from, to, opts);
  return r ? r.map((s) => s.pos) : null;
}
