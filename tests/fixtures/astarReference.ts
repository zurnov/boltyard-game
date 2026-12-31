// Frozen copy of src/sim/nav/astar.ts as it was before issue #134 (commit 7795937), kept as the
// oracle for tests/routeGolden.test.ts: the optimised A* and smoother must return exactly what
// this returns. Do not change it; replace it only when a deliberate route change is agreed.

// A* over the NavGrid: 8-connected, no corner cutting, one-way drops off ledges, optional
// jump-pad / elevator links, per-chassis terrain and hazard costs (hovers ignore both),
// dynamic blocked cells (props, enemy shields, raised elevators). String-pulling smoothing
// per link-free segment.

import type { Vec3 } from '../../src/shared/types';
import { NAV_MAX_STEP, type NavGrid, type NavLink } from '../../src/sim/nav/grid';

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
  /** Give up after expanding this many nodes. */
  maxExpand?: number;
}

/** One waypoint. A step with `link` means: drive to `link.entry`, ride it, arrive at `pos`. */
export interface PathStep {
  pos: Vec3;
  link?: NavLink;
}

class MinHeap {
  private keys: number[] = [];
  private pri: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(k: number, p: number): void {
    this.keys.push(k);
    this.pri.push(p);
    let i = this.keys.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.pri[parent]! <= this.pri[i]!) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  pop(): number {
    const top = this.keys[0]!;
    const lastK = this.keys.pop()!;
    const lastP = this.pri.pop()!;
    if (this.keys.length > 0) {
      this.keys[0] = lastK;
      this.pri[0] = lastP;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && this.pri[l]! < this.pri[m]!) m = l;
        if (r < this.keys.length && this.pri[r]! < this.pri[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number): void {
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
    [this.pri[a], this.pri[b]] = [this.pri[b]!, this.pri[a]!];
  }
}

const DIRS: readonly [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Cost multiplier for walking across a jump pad / elevator footprint. */
export const TRAVERSAL_WALK_COST = 6;

/** Movement cost multiplier of entering cell k for these options. */
export function cellCost(g: NavGrid, k: number, opts: PathOptions): number {
  let c = g.wallCost[k]!;
  // Driving over a pad launches you and an elevator may carry you off: avoid unless intended.
  if (g.traversalCell[k]) c *= TRAVERSAL_WALK_COST;
  if (!opts.hover) {
    if (g.hazard[k]) c *= opts.hazardCost ?? 8;
    const slow = g.slow[k]! * (1 - (opts.terrain ?? 0));
    if (slow > 0) c /= 1 - slow;
  }
  return c;
}

interface RawPath {
  cells: number[];
  /** links[i] = link used to ARRIVE at cells[i] (undefined for walking). */
  via: (NavLink | undefined)[];
}

/** A* over nodes (layer-aware: a node is one floor of one column). */
function search(g: NavGrid, sk: number, tk: number, opts: PathOptions): RawPath | null {
  const maxExpand = opts.maxExpand ?? 30000;
  const n = g.size;
  const gScore = new Float32Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const cameLink = new Map<number, NavLink>();
  const closed = new Uint8Array(n);
  const blocked = opts.blocked;
  const [ti, tj] = g.ijOf(tk);
  const th = g.height[tk]!;
  const h = (k: number): number => {
    const [i, j] = g.ijOf(k);
    const dx = Math.abs(i - ti);
    const dz = Math.abs(j - tj);
    // Height difference: a floor change needs at least that much ramp.
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz) + Math.abs(g.height[k]! - th) * 0.5;
  };
  const open = new MinHeap();
  gScore[sk] = 0;
  open.push(sk, h(sk));
  let expanded = 0;
  const free = (k: number): boolean => !blocked || !blocked[k] || k === tk;
  const relax = (k: number, nk: number, c: number, link?: NavLink): void => {
    const ng = gScore[k]! + c;
    if (ng < gScore[nk]!) {
      gScore[nk] = ng;
      came[nk] = k;
      if (link) cameLink.set(nk, link);
      else cameLink.delete(nk);
      open.push(nk, ng + h(nk));
    }
  };
  while (open.size > 0) {
    const k = open.pop();
    if (k === tk) break;
    if (closed[k]) continue;
    closed[k] = 1;
    if (++expanded > maxExpand) return null;
    for (const [di, dj, base] of DIRS) {
      const nk = g.stepTo(k, di, dj, true);
      if (nk < 0) continue;
      if (di !== 0 && dj !== 0 && (g.stepTo(k, di, 0, true) < 0 || g.stepTo(k, 0, dj, true) < 0)) continue;
      if (closed[nk] || !free(nk)) continue;
      const drop = g.height[k]! - g.height[nk]! > NAV_MAX_STEP;
      relax(k, nk, base * cellCost(g, nk, opts) * (drop ? 1.6 : 1));
    }
    if (opts.links) {
      const ls = g.links.get(k);
      if (ls) for (const l of ls) if (!closed[l.to] && free(l.to)) relax(k, l.to, l.cost, l);
    }
  }
  if (sk !== tk && came[tk] === -1) return null;
  const cells: number[] = [];
  const via: (NavLink | undefined)[] = [];
  let k = tk;
  let guard = 0;
  while (k !== -1 && guard++ < n) {
    cells.push(k);
    via.push(cameLink.get(k));
    if (k === sk) break;
    k = came[k]!;
  }
  cells.reverse();
  via.reverse();
  return { cells, via };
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

/**
 * Whether a robot can drive straight from node a to node b on the same floor (sampled along
 * the segment, following the floor through climbable steps only).
 */
export function gridLineClear(g: NavGrid, a: number, b: number, avoidHazard: boolean, blocked?: Uint8Array): boolean {
  const [ai, aj] = g.ijOf(a);
  const [bi, bj] = g.ijOf(b);
  const steps = Math.ceil(Math.hypot(bi - ai, bj - aj) * 3);
  let cur = a;
  let [pi, pj] = [ai, aj];
  const bad = (k: number, ci: number, cj: number): boolean =>
    (avoidHazard && (g.hazard[k] === 1 || g.slow[k]! > 0)) || (!!blocked && blocked[k] === 1) || (g.traversalCell[k] === 1 && !(ci === bi && cj === bj));
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const x = ai + (bi - ai) * t;
    const z = aj + (bj - aj) * t;
    const ci = Math.floor(x + 0.5);
    const cj = Math.floor(z + 0.5);
    if (ci !== pi || cj !== pj) {
      const nk = g.nodeNear(ci, cj, g.height[cur]!, NAV_MAX_STEP);
      if (nk < 0) return false;
      cur = nk;
      pi = ci;
      pj = cj;
    }
    if (bad(cur, ci, cj)) return false;
    // Thick line: lateral neighbours approximately 0.6 cells away on the same floor.
    for (const [ox, oz] of [
      [0.6, 0],
      [-0.6, 0],
      [0, 0.6],
      [0, -0.6],
    ] as const) {
      const oi = Math.floor(x + 0.5 + ox);
      const oj = Math.floor(z + 0.5 + oz);
      if (oi === ci && oj === cj) continue;
      const ok = g.nodeNear(oi, oj, g.height[cur]!, NAV_MAX_STEP);
      if (ok < 0 || bad(ok, oi, oj)) return false;
    }
  }
  return cur === b;
}

/** Remove intermediate nodes where a straight drive is clear. */
export function smoothPath(g: NavGrid, nodes: number[], avoidHazard = true, blocked?: Uint8Array): number[] {
  if (nodes.length <= 2) return nodes;
  const out: number[] = [nodes[0]!];
  let anchor = 0;
  while (anchor < nodes.length - 1) {
    let next = anchor + 1;
    for (let k = nodes.length - 1; k > anchor + 1; k--) {
      if (gridLineClear(g, nodes[anchor]!, nodes[k]!, avoidHazard, blocked)) {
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
    for (const k of smoothPath(g, seg, avoid, opts.blocked).slice(1)) out.push({ pos: g.centerOf(k) });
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
