// Layered 2.5D walkable grid (1 m cells) built by sampling the map colliders with downward
// rays. Each column (cell) holds one or more FLOOR NODES: layer 0 is the topmost surface
// (exactly the old single-layer grid, so heightfield maps are unchanged); layers 1.. are
// floors further down that have a ceiling above them with room for a robot (the underpass
// below a bridge deck). A node is `layer * cells + j * w + i`.
// Neighbouring nodes connect when the height step is climbable (ramps), and a robot may also
// DROP from a higher node to a lower node in a neighbouring column (one-way, no fall damage).
// Nodes carry hazard and terrain-slow values so A* can price them per chassis. Jump pads and
// elevators become one-way LINKS between nodes.
// Only map geometry is sampled: props and elevator platforms have their own collider tags
// and are handled as dynamic state (nav/dynamic.ts), so the grid is static per map.

import { CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS } from '../../shared/constants';
import { bakeTerrain, slopeSpeedFactor, terrainContains, terrainGradientAt, terrainHeightAt } from '../../shared/maps/terrain';
import type { MapDef } from '../../shared/maps/types';
import type { Vec3 } from '../../shared/types';
import { G_MAP, type ColliderTag, type Physics } from '../physics';
import { terrainAt } from '../terrain';

export const NAV_CELL = 1;
/** Max height difference between neighbouring nodes that a robot can step / climb. */
export const NAV_MAX_STEP = 0.45;
/** Max height a robot may drop to a lower neighbour (one-way edge). */
export const NAV_MAX_DROP = 7.5;
/** Surfaces higher than this are never floor (wall tops), unless the piece is marked `roofFloor`. */
export const NAV_MAX_FLOOR = 7;
/** Free height a lower floor needs under whatever is above it to count as floor. */
export const NAV_MIN_HEADROOM = 2 * (CAPSULE_RADIUS + CAPSULE_HALF_HEIGHT) + 0.2;
/** At most this many floors per column. */
export const NAV_MAX_LAYERS = 3;
/**
 * Solid within this height above a robot's floor, in the column it moves into, blocks it: a
 * ledge face (a floor that much higher), or the underside of whatever stands over the floor it
 * would drop to (a deck carrying a boxcar, a roof carrying a screen).
 */
export const NAV_LEDGE_FACE = 2.5;
/**
 * Issue #89: terrain (MapDef.terrain) is floor where its slope is at most this, degrees: kept
 * under the controller's MAX_SLOPE_DEG (35) so routes never ask for a climb the robot only just
 * makes. Between two terrain nodes the step rule becomes the same slope over the distance
 * (NAV_TERRAIN_GRADE per metre) instead of NAV_MAX_STEP; between terrain and built floor, or
 * built floors, NAV_MAX_STEP holds as before.
 */
export const NAV_TERRAIN_SLOPE_DEG = 30;
/** tan(NAV_TERRAIN_SLOPE_DEG), written out so every engine gets the same bits. */
export const NAV_TERRAIN_GRADE = 0.5773502691896257;
/** Step allowed between terrain nodes in neighbouring columns: straight, diagonal. */
const TERRAIN_STEP = NAV_TERRAIN_GRADE * NAV_CELL;
const TERRAIN_STEP_DIAG = NAV_TERRAIN_GRADE * NAV_CELL * Math.SQRT2;

export type NavLinkKind = 'pad' | 'elevator';

/** One-way traversal link (jump pad launch -> landing, elevator bottom -> top exit). */
export interface NavLink {
  kind: NavLinkKind;
  /** Index into MapDef.jumpPads / MapDef.elevators. */
  index: number;
  from: number;
  to: number;
  /** Path cost (≈ metres of walking it replaces, plus waiting). */
  cost: number;
  /** World-space point to drive to for this link (pad centre / platform centre). */
  entry: Vec3;
  /** World-space landing / exit point. */
  exit: Vec3;
}

const ORTHO = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** The moves of a route search, in the order A* tries them: [di, dj, base cost]. */
export const ROUTE_DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];
/** Moves per node: the stride of RouteTables.step and .drop. */
export const ROUTE_MOVES = ROUTE_DIRS.length;

/**
 * Static tables for route searches (issue #134), built once per grid: the moves A* would
 * otherwise recompute with stepTo on every expansion of every search, the same moves and links
 * reversed (for the walled-off-goal check), and each column's distance to the nearest column
 * without floor (for the smoother's line checks).
 */
export interface RouteTables {
  /**
   * `step[k * ROUTE_MOVES + d]`: the node a robot on node k reaches with move ROUTE_DIRS[d]
   * (stepTo(k, di, dj, true)), or -1. A diagonal move is -1 also when either orthogonal move
   * beside it is (no corner cutting).
   */
  step: Int32Array;
  /** `drop[k * ROUTE_MOVES + d]`: 1 when that move drops off a ledge (more than a step down: NavGrid.isDrop). */
  drop: Uint8Array;
  /**
   * Issue #89, maps with terrain only (null otherwise): `climb[k * ROUTE_MOVES + d]`, the cost
   * multiplier of that move for the slope policy, 1 / slopeSpeedFactor of its grade when it goes
   * up from terrain to terrain, else 1.
   */
  climb: Float32Array | null;
  /** Links leaving node k: `allLinks[linkIds[i]]` for i in [linkStart[k], linkStart[k + 1]), in `links` order. */
  linkStart: Int32Array;
  linkIds: Int32Array;
  /**
   * Per column (j * w + i): Chebyshev distance in columns to the nearest column with no walkable
   * floor at all, or off the grid (0 = this column has none), capped at 255. Lets a line check
   * find the wall it runs into without walking the floor (see gridLineClear).
   */
  wallDist: Uint8Array;
  /** Nodes with a move into node k: `movePreds[i]` for i in [movePredStart[k], movePredStart[k + 1]). */
  movePredStart: Int32Array;
  movePreds: Int32Array;
  /** Nodes with a link into node k, the same way. */
  linkPredStart: Int32Array;
  linkPreds: Int32Array;
}

export class NavGrid {
  readonly minX: number;
  readonly minZ: number;
  readonly w: number;
  readonly d: number;
  /** Floors per column at most (1 on a pure heightfield map). */
  readonly layers: number;
  /** w * d */
  readonly cells: number;
  /** Per node: floor height; `exists` says whether the node was sampled at all. */
  readonly height: Float32Array;
  /** Per node: height of the underside of the first map solid above the floor (Infinity if open). */
  readonly ceiling: Float32Array;
  readonly exists: Uint8Array;
  readonly walkable: Uint8Array;
  readonly hazard: Uint8Array;
  /** Terrain slow fraction 0..0.4 of the zone under the node (before the frame's terrain stat). */
  readonly slow: Float32Array;
  /** 1 = clear, >1 = near a wall/drop (discourage hugging). */
  readonly wallCost: Float32Array;
  /** Links leaving each node (node -> links). */
  readonly links = new Map<number, NavLink[]>();
  readonly allLinks: NavLink[] = [];
  /** Nodes covered by a jump pad or elevator footprint (no deploying, avoid idling). */
  readonly traversalCell: Uint8Array;
  /**
   * Nodes of each lift's shaft at its low stop: the footprint plus a robot's radius
   * (CAPSULE_RADIUS), where a robot's body would overlap the column that fills the shaft while
   * the platform is off its bottom stop (the sim's blockedCells stamps the bare footprint). The
   * fairness measure treats them as shut unless the route rides the lift (nav/measure.ts).
   */
  readonly liftShaft: Uint8Array;
  /** Issue #89: 1 where the node's floor is the terrain (not a built piece). All 0 on a map without terrain. */
  readonly terrain: Uint8Array;

  constructor(minX: number, minZ: number, w: number, d: number, layers = 1) {
    this.minX = minX;
    this.minZ = minZ;
    this.w = w;
    this.d = d;
    this.layers = layers;
    this.cells = w * d;
    const n = this.cells * layers;
    this.height = new Float32Array(n);
    this.ceiling = new Float32Array(n).fill(Infinity);
    this.exists = new Uint8Array(n);
    this.walkable = new Uint8Array(n);
    this.hazard = new Uint8Array(n);
    this.slow = new Float32Array(n);
    this.wallCost = new Float32Array(n).fill(1);
    this.traversalCell = new Uint8Array(n);
    this.liftShaft = new Uint8Array(n);
    this.terrain = new Uint8Array(n);
  }

  /** Total node count (cells × layers); size of per-node arrays such as blockedCells. */
  get size(): number {
    return this.cells * this.layers;
  }

  /** Top-layer node of a column (the old single-layer cell index). */
  idx(i: number, j: number): number {
    return j * this.w + i;
  }
  node(i: number, j: number, layer: number): number {
    return layer * this.cells + j * this.w + i;
  }
  layerOf(k: number): number {
    return Math.floor(k / this.cells);
  }
  /** [i, j] of a node. */
  ijOf(k: number): [number, number] {
    const c = k % this.cells;
    const i = c % this.w;
    return [i, (c - i) / this.w];
  }
  inBounds(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.w && j < this.d;
  }
  cellOf(x: number, z: number): [number, number] {
    return [Math.floor((x - this.minX) / NAV_CELL), Math.floor((z - this.minZ) / NAV_CELL)];
  }
  /** Walkable node of the column under p best matching p's height (-1 if none). */
  cellIndexOf(p: Vec3): number {
    const [i, j] = this.cellOf(p[0], p[2]);
    if (!this.inBounds(i, j)) return -1;
    return this.nodeNear(i, j, p[1], Infinity, true);
  }
  /**
   * Node of column (i, j) whose floor best matches a body standing at height y: the highest
   * floor at or below y + 1 (else the closest), within `tol` of y. Walkable only by default.
   */
  nodeNear(i: number, j: number, y: number, tol = Infinity, walkableOnly = true): number {
    if (!this.inBounds(i, j)) return -1;
    let best = -1;
    let bestScore = Infinity;
    for (let l = 0; l < this.layers; l++) {
      const k = this.node(i, j, l);
      if (!this.exists[k] || (walkableOnly && !this.walkable[k])) continue;
      const dh = this.height[k]! - y;
      if (Math.abs(dh) > tol) continue;
      const score = dh <= 1 ? -dh : 100 + dh;
      if (score < bestScore) {
        bestScore = score;
        best = k;
      }
    }
    return best;
  }
  center(i: number, j: number): Vec3 {
    return this.centerOf(this.idx(i, j));
  }
  centerOf(k: number): Vec3 {
    const [i, j] = this.ijOf(k);
    return [this.minX + (i + 0.5) * NAV_CELL, this.height[k]!, this.minZ + (j + 0.5) * NAV_CELL];
  }
  /** Any walkable floor in this column. */
  isWalkable(i: number, j: number): boolean {
    if (!this.inBounds(i, j)) return false;
    for (let l = 0; l < this.layers; l++) if (this.walkable[this.node(i, j, l)]) return true;
    return false;
  }
  /** Walkable nodes of a column. */
  nodesAt(i: number, j: number): number[] {
    const out: number[] = [];
    if (!this.inBounds(i, j)) return out;
    for (let l = 0; l < this.layers; l++) {
      const k = this.node(i, j, l);
      if (this.walkable[k]) out.push(k);
    }
    return out;
  }
  /**
   * The node a robot on node `a` reaches by moving one cell by (di, dj): a floor within a
   * climbable step, else (with `drop`) the highest floor it would fall onto. -1 if none.
   */
  stepTo(a: number, di: number, dj: number, drop = true): number {
    if (!this.walkable[a]) return -1;
    const [i, j] = this.ijOf(a);
    const ni = i + di;
    const nj = j + dj;
    if (!this.inBounds(ni, nj)) return -1;
    const ha = this.height[a]!;
    let level = -1;
    let levelDh = Infinity;
    let fall = -1;
    let fallK = -1;
    let fallH = -Infinity;
    let blocked = false;
    for (let l = 0; l < this.layers; l++) {
      const k = this.node(ni, nj, l);
      if (!this.exists[k]) continue;
      const dh = this.height[k]! - ha;
      const step = this.stepLimit(a, k, di, dj);
      if (Math.abs(dh) <= step) {
        if (this.walkable[k] && Math.abs(dh) < levelDh) {
          level = k;
          levelDh = Math.abs(dh);
        }
      } else if (dh > step && dh < NAV_LEDGE_FACE) {
        // A wall / ledge face right in front: cannot fall through it.
        blocked = true;
      } else if (dh < -step && dh >= -NAV_MAX_DROP && this.height[k]! > fallH) {
        fallH = this.height[k]!;
        fallK = k;
        fall = this.walkable[k] ? k : -2;
      }
    }
    if (level >= 0) return level;
    if (!drop || blocked) return -1;
    // Something solid over the floor below reaches up in front of the robot (a boxcar on the
    // deck it stands on): it cannot fall through that.
    if (fallK >= 0 && this.ceiling[fallK]! < ha + NAV_LEDGE_FACE) return -1;
    return fall >= 0 ? fall : -1;
  }
  /**
   * Whether the move from node a to node b (columns (di, dj) apart) goes down further than a
   * step: off a ledge, not down a slope.
   */
  isDrop(a: number, b: number, di: number, dj: number): boolean {
    return this.height[a]! - this.height[b]! > this.stepLimit(a, b, di, dj);
  }
  /**
   * Height a robot can step between node a and node b in a neighbouring column (di, dj apart):
   * NAV_MAX_STEP, or between two terrain nodes the terrain slope limit over the distance (issue #89).
   */
  stepLimit(a: number, b: number, di: number, dj: number): number {
    if (this.terrain[a] !== 1 || this.terrain[b] !== 1) return NAV_MAX_STEP;
    return di !== 0 && dj !== 0 ? TERRAIN_STEP_DIAG : TERRAIN_STEP;
  }
  /**
   * The walkable node of column (i, j) a robot on node `from` in a neighbouring column (a
   * diagonal one at most) reaches without climbing or dropping: within NAV_MAX_STEP of its floor,
   * or between terrain nodes, within the terrain slope over a diagonal. -1 if none. Line checks
   * and route measures follow the floor with it.
   */
  levelNode(from: number, i: number, j: number): number {
    const k = this.nodeNear(i, j, this.height[from]!, NAV_MAX_STEP);
    if (k >= 0 || this.terrain[from] !== 1 || !this.inBounds(i, j)) return k;
    let best = -1;
    let bestDh = TERRAIN_STEP_DIAG;
    for (let l = 0; l < this.layers; l++) {
      const q = this.node(i, j, l);
      if (!this.walkable[q] || this.terrain[q] !== 1) continue;
      const dh = Math.abs(this.height[q]! - this.height[from]!);
      if (dh <= bestDh) {
        bestDh = dh;
        best = q;
      }
    }
    return best;
  }
  /** Can a robot step (both ways) from node a to the neighbour column (di, dj)? */
  passableStep(a: number, di: number, dj: number): number {
    return this.stepTo(a, di, dj, false);
  }
  /** Old column API (top layer): step between neighbouring cells both ways. */
  passable(ai: number, aj: number, bi: number, bj: number): boolean {
    const a = this.nodeNear(ai, aj, Infinity);
    return a >= 0 && this.stepTo(a, bi - ai, bj - aj, false) >= 0;
  }
  /** Height of the floor under a world point (best node), or the fallback. */
  floorAt(x: number, z: number, fallback: number): number {
    const [i, j] = this.cellOf(x, z);
    const k = this.nodeNear(i, j, fallback);
    return k >= 0 ? this.height[k]! : fallback;
  }

  /** Nearest walkable node to column (i, j), preferring floors near height `near`. */
  nearestNode(i: number, j: number, maxR = 12, near?: number): number {
    const y = near ?? Infinity;
    const direct = this.nodeNear(i, j, y, near === undefined ? Infinity : 1.2);
    if (direct >= 0) return direct;
    for (let r = 1; r <= maxR; r++) {
      let best = -1;
      let bestCost = Infinity;
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          for (const k of this.nodesAt(i + di, j + dj)) {
            const dh = near === undefined ? 0 : Math.abs(this.height[k]! - near);
            const c = di * di + dj * dj + this.wallCost[k]! + dh * dh * 4;
            if (c < bestCost) {
              bestCost = c;
              best = k;
            }
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Old API: nearest walkable column [i, j] (top-most floor preference). */
  nearestWalkable(i: number, j: number, maxR = 12, near?: number): [number, number] | null {
    const k = this.nearestNode(i, j, maxR, near);
    return k >= 0 ? this.ijOf(k) : null;
  }

  /** Nearest walkable node to a world point, preferring floors at the point's height. */
  nearestCell(p: Vec3, maxR = 12): number {
    const [i, j] = this.cellOf(p[0], p[2]);
    return this.nearestNode(i, j, maxR, p[1]);
  }

  private tables: RouteTables | null = null;

  /**
   * Move tables for route searches. Built on first use and kept: the grid must not change after
   * that (NavGrid.build finishes the grid before anything searches it, and getNavGrid builds the
   * tables with the grid, so the cost lands with the grid build, not on a plan).
   */
  routeTables(): RouteTables {
    if (this.tables) return this.tables;
    const n = this.size;
    const step = new Int32Array(n * ROUTE_MOVES).fill(-1);
    const drop = new Uint8Array(n * ROUTE_MOVES);
    const climb = this.terrain.includes(1) ? new Float32Array(n * ROUTE_MOVES).fill(1) : null;
    for (let k = 0; k < n; k++) {
      if (!this.walkable[k]) continue;
      for (let d = 0; d < ROUTE_MOVES; d++) {
        const [di, dj] = ROUTE_DIRS[d]!;
        const nk = this.stepTo(k, di, dj, true);
        if (nk < 0) continue;
        if (di !== 0 && dj !== 0 && (this.stepTo(k, di, 0, true) < 0 || this.stepTo(k, 0, dj, true) < 0)) continue;
        step[k * ROUTE_MOVES + d] = nk;
        drop[k * ROUTE_MOVES + d] = this.isDrop(k, nk, di, dj) ? 1 : 0;
        const rise = this.height[nk]! - this.height[k]!;
        if (climb && rise > 0 && this.terrain[k] === 1 && this.terrain[nk] === 1) climb[k * ROUTE_MOVES + d] = 1 / slopeSpeedFactor(rise / (NAV_CELL * ROUTE_DIRS[d]![2]));
      }
    }
    const linkStart = new Int32Array(n + 1);
    for (const [from, list] of this.links) linkStart[from + 1] = list.length;
    for (let k = 0; k < n; k++) linkStart[k + 1] = linkStart[k + 1]! + linkStart[k]!;
    const linkIds = new Int32Array(linkStart[n]!);
    const linkId = new Map(this.allLinks.map((l, i) => [l, i]));
    for (const [from, list] of this.links) list.forEach((l, i) => (linkIds[linkStart[from]! + i] = linkId.get(l)!));
    const moves = invert(n, (k, add) => {
      for (let d = 0; d < ROUTE_MOVES; d++) if (step[k * ROUTE_MOVES + d]! >= 0) add(step[k * ROUTE_MOVES + d]!);
    });
    const links = invert(n, (k, add) => {
      for (let i = linkStart[k]!; i < linkStart[k + 1]!; i++) add(this.allLinks[linkIds[i]!]!.to);
    });
    this.tables = {
      step,
      drop,
      climb,
      linkStart,
      linkIds,
      wallDist: this.wallDistances(),
      movePredStart: moves.start,
      movePreds: moves.list,
      linkPredStart: links.start,
      linkPreds: links.list,
    };
    return this.tables;
  }

  /** RouteTables.wallDist: two chamfer passes with unit weights give the Chebyshev distance. */
  private wallDistances(): Uint8Array {
    const { w, d } = this;
    const dist = new Uint8Array(w * d);
    for (let j = 0; j < d; j++) {
      for (let i = 0; i < w; i++) {
        // Off the grid counts as no floor: the edge column is 1 from it, unless it has none itself.
        dist[j * w + i] = this.isWalkable(i, j) ? Math.min(255, i + 1, j + 1, w - i, d - j) : 0;
      }
    }
    // Each pass takes the 4 neighbours already final in its sweep direction dir (+1 forward,
    // -1 back): (i - dir, j), and the three in row j - dir.
    const pass = (i: number, j: number, dir: number): void => {
      const c = j * w + i;
      let best = dist[c]!;
      if (i - dir >= 0 && i - dir < w) best = Math.min(best, dist[c - dir]! + 1);
      const r = j - dir;
      if (r >= 0 && r < d) {
        for (let ni = i - 1; ni <= i + 1; ni++) if (ni >= 0 && ni < w) best = Math.min(best, dist[r * w + ni]! + 1);
      }
      dist[c] = best;
    };
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) pass(i, j, 1);
    for (let j = d - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) pass(i, j, -1);
    return dist;
  }

  addLink(l: NavLink): void {
    this.tables = null;
    this.allLinks.push(l);
    const list = this.links.get(l.from);
    if (list) list.push(l);
    else this.links.set(l.from, [l]);
  }

  static build(map: MapDef, physics: Physics): NavGrid {
    const b = map.bounds;
    const w = Math.ceil((b.maxX - b.minX) / NAV_CELL);
    const d = Math.ceil((b.maxZ - b.minZ) / NAV_CELL);
    // Issue #89: terrain may rise above the old 40 m sampling start or fall below its reach.
    const tb = map.terrain ? bakeTerrain(map.terrain) : null;
    const top = tb ? Math.max(40, tb.max + 10) : 40;
    const depth = tb ? Math.max(60, 10 - tb.min) : 60;
    const mapOnly = (t: { kind: string; navIgnore?: boolean }): boolean => t.kind !== 'map' || !!t.navIgnore;
    // Sample every column: the top surface, then floors below it that have headroom.
    type Floor = { y: number; hazard: boolean; ceiling: number; roof: boolean; terrain: boolean };
    const roofOf = (primIndex: number): boolean => !!map.primitives[primIndex]?.roofFloor;
    // Ceilings matter up to the highest point a drop onto a floor can start from, plus a body.
    const ceilingProbe = NAV_MAX_DROP + NAV_LEDGE_FACE + 0.5;
    const columns: Floor[][] = [];
    let layers = 1;
    for (let j = 0; j < d; j++) {
      for (let i = 0; i < w; i++) {
        const x = b.minX + (i + 0.5) * NAV_CELL;
        const z = b.minZ + (j + 0.5) * NAV_CELL;
        const floors: Floor[] = [];
        const skip = new Set<number>();
        let y = top;
        for (let n = 0; n < 8 && floors.length < NAV_MAX_LAYERS; n++) {
          const hit = physics.raycast([x, y, z], [0, -1, 0], y + depth, G_MAP, (t) => mapOnly(t) || (t.kind === 'map' && skip.has(t.primIndex)));
          if (!hit || hit.tag.kind !== 'map') break;
          skip.add(hit.tag.primIndex);
          const fy = hit.point[1];
          const terrain = hit.tag.terrain === true;
          if (floors.length === 0) floors.push({ y: fy, hazard: hit.tag.hazard, ceiling: Infinity, roof: roofOf(hit.tag.primIndex), terrain });
          else {
            // A lower floor only counts with room for a robot under what is above it.
            const up = physics.raycast([x, fy + 0.05, z], [0, 1, 0], ceilingProbe, G_MAP, mapOnly);
            if ((!up || up.distance > NAV_MIN_HEADROOM) && fy < floors[floors.length - 1]!.y - NAV_MIN_HEADROOM) {
              floors.push({ y: fy, hazard: hit.tag.hazard, ceiling: up ? up.point[1] : Infinity, roof: roofOf(hit.tag.primIndex), terrain });
            }
          }
          y = fy - 0.01;
        }
        layers = Math.max(layers, floors.length);
        columns.push(floors);
      }
    }
    const g = new NavGrid(b.minX, b.minZ, w, d, layers);
    for (let c = 0; c < w * d; c++) {
      const floors = columns[c]!;
      const i = c % w;
      const j = (c - i) / w;
      floors.forEach((f, l) => {
        const k = g.node(i, j, l);
        const x = b.minX + (i + 0.5) * NAV_CELL;
        const z = b.minZ + (j + 0.5) * NAV_CELL;
        g.exists[k] = 1;
        g.height[k] = f.y;
        g.ceiling[k] = f.ceiling;
        if (f.terrain && tb) {
          // Issue #89: terrain is floor at any height where it is not too steep.
          g.terrain[k] = 1;
          const [gx, gz] = terrainGradientAt(tb, x, z);
          // (squared: + and × only, the same bits on every engine)
          g.walkable[k] = gx * gx + gz * gz <= NAV_TERRAIN_GRADE * NAV_TERRAIN_GRADE ? 1 : 0;
        } else {
          // Built floor on terrain counts its NAV_MAX_FLOOR from the ground under it.
          const ground = tb && terrainContains(tb, x, z) ? Math.max(0, terrainHeightAt(tb, x, z)) : 0;
          g.walkable[k] = f.y <= NAV_MAX_FLOOR + ground || f.roof ? 1 : 0;
        }
        const tr = terrainAt(map, [x, f.y, z]);
        g.hazard[k] = f.hazard || tr.dps > 0 ? 1 : 0;
        g.slow[k] = tr.slow;
      });
    }

    // Diagonal slots: a node whose four orthogonal neighbours are open but whose two opposite
    // diagonal neighbours are both solid sits between two obstacles' corners (two masses meeting
    // corner to corner, or leaving a gap about 1 m wide on the diagonal). A* refuses to cut a
    // corner on one diagonal move, but through this node it passes the gap in two moves. At 1 m
    // cells that gap may be anything from 0 to about 2.8 m, so it is measured on the colliders:
    // if it is narrower than a robot (2 × CAPSULE_RADIUS) the node is not floor. Solid means a
    // neighbour column the robot cannot move to at all (a wall, a ledge face, the map edge); one
    // it can drop to is not. Nodes are judged on the floor as sampled, before any is removed.
    const pinched: number[] = [];
    for (let k = 0; k < g.size; k++) {
      if (!g.walkable[k]) continue;
      const open = (di: number, dj: number): boolean => g.stepTo(k, di, dj, true) >= 0;
      if (!open(1, 0) || !open(-1, 0) || !open(0, 1) || !open(0, -1)) continue;
      for (const dj of [1, -1]) {
        if (open(1, dj) || open(-1, -dj)) continue;
        if (cornerGap(g, physics, k, 1, dj, mapOnly) < 2 * CAPSULE_RADIUS) {
          pinched.push(k);
          break;
        }
      }
    }
    for (const k of pinched) g.walkable[k] = 0;

    // Traversal links (always built from map data; whether they are USABLE is decided per
    // query, because the behaviour lives in the sim — see nav/dynamic.ts traversalActive).
    buildLinks(g, map);

    // Keep only nodes reachable from the spawn points by climbable steps (both ways), i.e.
    // floor a robot can reach AND come back from by ramp. Drops and links are excluded, so
    // a pit you can fall into but not leave is never counted as floor (maps must not have
    // any; tests/maps.test.ts checks), and pads/elevators stay shortcuts only.
    const n = g.size;
    const reach = new Uint8Array(n);
    const queue: number[] = [];
    for (const team of ['red', 'blue'] as const) {
      for (const s of map.spawns[team]) {
        const k = g.cellIndexOf(s);
        if (k >= 0 && !reach[k]) {
          reach[k] = 1;
          queue.push(k);
        }
      }
    }
    while (queue.length > 0) {
      const k = queue.pop()!;
      for (const [di, dj] of ORTHO) {
        const nk = g.stepTo(k, di, dj, false);
        if (nk < 0 || reach[nk]) continue;
        // Both ways: the neighbour must be able to step back.
        if (g.stepTo(nk, -di, -dj, false) !== k) continue;
        reach[nk] = 1;
        queue.push(nk);
      }
    }
    // Stage 11: floor reached only by a jump pad or an elevator (a roof, the tree house deck)
    // also counts, if a robot can leave it again by stepping, dropping or another link back to
    // ramp-reachable floor — so it is a shortcut destination, never a pit. Maps whose link
    // targets are all ramp-reachable (every map before Wrenfield) are unchanged.
    for (let changed = true; changed; ) {
      changed = false;
      for (const l of g.allLinks) {
        if (!reach[l.from] || reach[l.to] || !g.walkable[l.to]) continue;
        const region: number[] = [l.to];
        const inRegion = new Set<number>(region);
        for (let q = 0; q < region.length; q++) {
          const k = region[q]!;
          for (const [di, dj] of ORTHO) {
            const nk = g.stepTo(k, di, dj, false);
            if (nk < 0 || reach[nk] || inRegion.has(nk) || !g.walkable[nk]) continue;
            if (g.stepTo(nk, -di, -dj, false) !== k) continue;
            inRegion.add(nk);
            region.push(nk);
          }
        }
        const leaves = region.some((k) => ORTHO.some(([di, dj]) => {
          const nk = g.stepTo(k, di, dj, true);
          return nk >= 0 && reach[nk] === 1;
        }) || (g.links.get(k) ?? []).some((x) => reach[x.to] === 1));
        if (!leaves) continue;
        for (const k of region) reach[k] = 1;
        changed = true;
      }
    }
    for (let k = 0; k < n; k++) if (!reach[k]) g.walkable[k] = 0;
    // Drop links whose ends are not floor.
    for (const l of [...g.allLinks]) {
      if (!g.walkable[l.from] || !g.walkable[l.to]) {
        g.allLinks.splice(g.allLinks.indexOf(l), 1);
        const list = g.links.get(l.from);
        if (list) list.splice(list.indexOf(l), 1);
      }
    }

    // Wall proximity cost: nodes within 1-2 cells of an impassable edge cost more.
    const edge = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      if (!g.walkable[k]) continue;
      for (const [di, dj] of ORTHO) if (g.stepTo(k, di, dj, false) < 0) edge[k] = 1;
    }
    for (let k = 0; k < n; k++) {
      if (!g.walkable[k]) continue;
      const [i, j] = g.ijOf(k);
      const h = g.height[k]!;
      let near = 99;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const ci = i + di;
          const cj = j + dj;
          if (!g.inBounds(ci, cj)) continue;
          for (let l = 0; l < g.layers; l++) {
            const q = g.node(ci, cj, l);
            if (edge[q] && Math.abs(g.height[q]! - h) < 1) near = Math.min(near, Math.max(Math.abs(di), Math.abs(dj)));
          }
        }
      }
      g.wallCost[k] = near === 0 ? 4 : near === 1 ? 2.5 : near === 2 ? 1.4 : 1;
    }
    return g;
  }
}

/**
 * Reverse adjacency in compressed rows: `edges(k, add)` calls add(to) for every edge k -> to;
 * the result lists, for each node, the nodes with an edge into it (in increasing order).
 */
function invert(n: number, edges: (k: number, add: (to: number) => void) => void): { start: Int32Array; list: Int32Array } {
  const start = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) edges(k, (to) => (start[to + 1] = start[to + 1]! + 1));
  for (let k = 0; k < n; k++) start[k + 1] = start[k + 1]! + start[k]!;
  const list = new Int32Array(start[n]!);
  const fill = start.slice(0, n);
  for (let k = 0; k < n; k++) edges(k, (to) => (list[(fill[to] = fill[to]! + 1) - 1] = k));
  return { start, list };
}

function buildLinks(g: NavGrid, map: MapDef): void {
  (map.jumpPads ?? []).forEach((p, index) => {
    const r = p.radius ?? 1.6;
    markDisc(g, p.pos, r);
    const from = g.nearestCell(p.pos, 2);
    const to = g.nearestCell(p.target, 3);
    if (from < 0 || to < 0) return;
    const dist = Math.hypot(p.target[0] - p.pos[0], p.target[2] - p.pos[2]);
    g.addLink({ kind: 'pad', index, from, to, cost: 3 + dist * 0.5, entry: [...p.pos] as Vec3, exit: [...p.target] as Vec3 });
  });
  (map.elevators ?? []).forEach((e, index) => {
    const yaw = ((e.rotY ?? 0) * Math.PI) / 180;
    const hx = e.size[0] / 2;
    const hz = e.size[2] / 2;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const inside = (x: number, z: number, pad = 0): boolean => {
      const dx = x - e.pos[0];
      const dz = z - e.pos[2];
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      return Math.abs(lx) <= hx + pad && Math.abs(lz) <= hz + pad;
    };
    const topY = e.pos[1] + e.rise;
    let bestExit = -1;
    let bestD = Infinity;
    for (let j = 0; j < g.d; j++) {
      for (let i = 0; i < g.w; i++) {
        const x = g.minX + (i + 0.5) * NAV_CELL;
        const z = g.minZ + (j + 0.5) * NAV_CELL;
        if (inside(x, z, CAPSULE_RADIUS)) {
          const k = g.nodeNear(i, j, e.pos[1], 1, false);
          if (k >= 0) g.liftShaft[k] = 1;
        }
        if (inside(x, z)) {
          const k = g.nodeNear(i, j, e.pos[1], 1, false);
          if (k >= 0) g.traversalCell[k] = 1;
          continue;
        }
        if (!inside(x, z, 1.6)) continue;
        const k = g.nodeNear(i, j, topY, 0.35);
        if (k < 0) continue;
        const dd = Math.hypot(x - e.pos[0], z - e.pos[2]);
        if (dd < bestD) {
          bestD = dd;
          bestExit = k;
        }
      }
    }
    const [ei, ej] = g.cellOf(e.pos[0], e.pos[2]);
    const from = g.nodeNear(ei, ej, e.pos[1], 1);
    if (from < 0 || bestExit < 0) return;
    const travel = e.travelTime ?? 3;
    const dwell = e.dwell ?? 3;
    // Expected wait ≈ half a cycle + the ride.
    g.addLink({ kind: 'elevator', index, from, to: bestExit, cost: 4 + (travel + dwell) * 2.2, entry: [...e.pos] as Vec3, exit: g.centerOf(bestExit) });
  });
}

/**
 * Free width between the obstacles on the two sides of node k along the diagonal (di, dj):
 * horizontal rays from the node centre at two body heights, fanned ±60° round each of the two
 * opposite directions, and the closest pair of hit points from the two fans. Infinity when a
 * fan hits nothing within reach.
 */
function cornerGap(g: NavGrid, physics: Physics, k: number, di: number, dj: number, ignore: (t: ColliderTag) => boolean): number {
  const c = g.centerOf(k);
  const reach = 2.5;
  const fans: [number, number][][] = [[], []];
  for (let side = 0; side < 2; side++) {
    const base = Math.atan2(side === 0 ? dj : -dj, side === 0 ? di : -di);
    for (let s = -4; s <= 4; s++) {
      const a = base + (s * Math.PI) / 12;
      const dir: Vec3 = [Math.cos(a), 0, Math.sin(a)];
      for (const up of [0.7, 1.6]) {
        const hit = physics.raycast([c[0], c[1] + up, c[2]], dir, reach, G_MAP, ignore);
        if (hit) fans[side]!.push([hit.point[0], hit.point[2]]);
      }
    }
  }
  let best = Infinity;
  for (const p of fans[0]!) for (const q of fans[1]!) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
  return best;
}

function markDisc(g: NavGrid, p: Vec3, r: number): void {
  for (let j = 0; j < g.d; j++) {
    for (let i = 0; i < g.w; i++) {
      const x = g.minX + (i + 0.5) * NAV_CELL;
      const z = g.minZ + (j + 0.5) * NAV_CELL;
      if (Math.hypot(x - p[0], z - p[2]) > r) continue;
      const k = g.nodeNear(i, j, p[1], 1, false);
      if (k >= 0) g.traversalCell[k] = 1;
    }
  }
}

const cache = new Map<string, NavGrid>();

/** Nav grids are deterministic per map, so they are cached by map id. */
export function getNavGrid(map: MapDef, physics: Physics): NavGrid {
  let g = cache.get(map.id);
  if (!g) {
    g = NavGrid.build(map, physics);
    g.routeTables();
    cache.set(map.id, g);
  }
  return g;
}
