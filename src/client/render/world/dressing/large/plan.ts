// Large-map dressing plan: pure layout rules (no three.js) that every large-map theme dresses
// by (engine.ts), worked out from the map's primitives so the look follows the layout when it
// changes. Under test in tests/largePlan.test.ts.
//
// classify: what each piece is (floor, deck, roof, mass, wall, screen, cover, parapet, ramp,
// cylinder, perimeter, out of bounds, ...), from its shape, height, the map's floor levels and
// its team tag — a theme spec picks a surface and trims per class.
//
// dropEdges: the edges of the floors robots drive on where the floor ends in a drop — deck and
// roof edges over the street, pit rims over a sunk floor, the ring round a lift shaft. They get
// hazard bands (deck edges), retaining-wall facings (pit rims) and edge lines. An edge is not a
// drop where the floor carries on at the same height, where something stands on it (a wall, a
// parapet, a screen) or where a ramp meets it.
//
// footRuns: where a wall meets the floor in front of it, and at what height (the perimeter's
// edge line and pilasters follow the floor down into a pit and up onto a roof).
//
// outOfBoundsFaces: an out-of-bounds mass's footprint cut at the arena wall's outer face, and
// its faces that face the arena (dressed like the perimeter).

import { clipToRect, containsXZ, footprintOf, hasOutline, minWidthOf } from '../../../../../shared/maps/solids';
import { bakeTerrain, terrainContains, terrainHeightAt } from '../../../../../shared/maps/terrain';
import type { MapBounds, MapDef, MapPrimitive } from '../../../../../shared/maps/types';
import type { Vec3 } from '../../../../../shared/types';

// ------------------------------------------------------------------ piece classes

export type Role =
  /** Does not collide (decals, slow patches). */
  | 'decal'
  /** Ground pieces (their bottom is the map's lowest): sunk floors, the street. */
  | 'floor'
  /** Slabs ≤ 1.5 m thick whose top is a floor level (decks, bridges, docks over a pit). */
  | 'deck'
  /** The spawn bays' docks (tag `dock`). */
  | 'dock'
  | 'ramp'
  | 'cylinder'
  /** The arena wall (tag `wall`, ≤ 2.2 m thick). */
  | 'perimeter'
  /** Masses that fill what is not floor (tag `wall` and thick, or a tag the spec names). */
  | 'outOfBounds'
  /** ≤ 1.5 m thin, ≤ 1.5 m tall: parapets on decks, kerbs and rails along pit rims. */
  | 'parapet'
  /** ≤ 1.5 m thin, ≤ 4 m tall, standing 3 m or more up: screens on upper floors. */
  | 'screen'
  /** Low cover: thin and ≤ 2.6 m, or any block ≤ 2.6 m tall off the levels. */
  | 'cover'
  /** Thin and taller: walls of buildings, gatehouses. */
  | 'wall'
  /** A building whose roof is an upper floor. */
  | 'roof'
  /** A block rising from a sunk floor to a floor level (an island, a pier). */
  | 'plinth'
  /** Rises above the top floor level: buildings nobody stands on. */
  | 'mass'
  /** Taller than cover, between the levels (stacks, bins). */
  | 'block';

export type Level = 'sunk' | 'street' | 'upper';
export type Team = 'red' | 'blue';

export interface PieceClass {
  role: Role;
  team: Team | null;
  /** The level of the piece's top. */
  level: Level;
}

export interface LayoutInfo {
  /** Floor heights robots use (floorLevels). */
  levels: readonly number[];
  /** Lowest bottom of any piece: the shared bottom of the ground pieces. */
  groundBottom: number;
  /** Highest floor level. */
  topLevel: number;
  /** Tags of out-of-bounds pieces besides `wall` (a spec's `outOfBoundsTags`). */
  outOfBoundsTags?: RegExp;
  /**
   * A terrain map's ground (issue #90): the terrain height at (x, z), null off its grid. A piece over
   * the terrain is measured from the ground under it (classify).
   */
  ground?: (x: number, z: number) => number | null;
}

const LEVEL_TOL = 0.3;

/** Level of a height: below -2 m sunk, below 3.5 m street, else upper. */
export const levelOf = (y: number): Level => (y < -2 ? 'sunk' : y < 3.5 ? 'street' : 'upper');
export const teamOf = (p: MapPrimitive): Team | null => (/Red$/.test(p.material) ? 'red' : /Blue$/.test(p.material) ? 'blue' : null);
const onLevel = (y: number, levels: readonly number[]): boolean => levels.some((l) => Math.abs(y - l) <= LEVEL_TOL);

/** The layout facts classify needs, from a map. */
export function layoutOf(map: Pick<MapDef, 'primitives' | 'spawns' | 'pickups'> & Partial<Pick<MapDef, 'perches' | 'jumpPads' | 'elevators' | 'terrain'>>, outOfBoundsTags?: RegExp): LayoutInfo {
  const t = map.terrain ? bakeTerrain(map.terrain) : null;
  const ground = t ? (x: number, z: number): number | null => (terrainContains(t, x, z) ? terrainHeightAt(t, x, z) : null) : undefined;
  // on a terrain map a point on the ground is no floor level (the ground is every height)
  const levels = floorLevels(map, ground && ((p) => { const g = ground(p[0], p[2]); return g !== null && Math.abs(p[1] - g) < 0.05; }));
  return {
    levels,
    groundBottom: Math.min(...map.primitives.map((q) => q.pos[1] - q.size[1] / 2)),
    topLevel: Math.max(...levels),
    ...(outOfBoundsTags ? { outOfBoundsTags } : {}),
    ...(ground ? { ground } : {}),
  };
}

/** What a primitive is, for its surface and its trims (see Role). */
export function classify(p: MapPrimitive, info: LayoutInfo): PieceClass {
  const h = p.size[1];
  const bottom = p.pos[1] - h / 2;
  const top = p.pos[1] + h / 2;
  // over terrain (issue #90): heights count from the ground under the piece
  const g = info.ground ? groundUnder(p, info.ground) : null;
  const c = (role: Role): PieceClass => ({ role, team: teamOf(p), level: levelOf(g === null ? top : top - g) });
  if (p.solid === false) return c('decal');
  if (p.kind === 'ramp') return c('ramp');
  // (a prism or convex piece by the narrowest way across its outline, not its box: issue #93)
  const minW = minWidthOf(p);
  if (p.material === 'wall' && p.kind === 'box' && minW <= 2.2) return c('perimeter');
  if (p.material === 'wall' || info.outOfBoundsTags?.test(p.material)) return c('outOfBounds');
  if (p.kind === 'cylinder') return c('cylinder');
  if (p.material === 'dock') return c('dock');
  if (g !== null) {
    // what shows above the ground: a block sunk into a hillside reads by its visible part
    const foot = Math.max(bottom, g);
    const shows = top - foot;
    if (minW <= 1.5) {
      if (shows <= 1.5) return c('parapet');
      if (foot - g >= 3 && shows <= 4) return c('screen');
      if (shows <= 2.6) return c('cover');
      return c('wall');
    }
    if (shows <= 1.5) return c('deck');
    if (onLevel(top, info.levels) && levelOf(top - g) === 'upper') return c('roof');
    if (top - g > TOP_FLOOR_LEVEL + 0.5) return c('mass');
    return c(shows <= 2.6 ? 'cover' : 'block');
  }
  if (bottom <= info.groundBottom + 0.01) return c('floor');
  if (minW <= 1.5) {
    if (h <= 1.5) return c('parapet');
    if (bottom >= 3 && h <= 4) return c('screen');
    if (h <= 2.6) return c('cover');
    return c('wall');
  }
  const level = onLevel(top, info.levels);
  if (level && h <= 1.5) return c('deck');
  if (level && levelOf(top) === 'upper') return c('roof');
  if (level && bottom < -2) return c('plinth');
  if (top > info.topLevel + 0.5) return c('mass');
  return c(h <= 2.6 ? 'cover' : 'block');
}

/** The lowest ground under a piece's footprint (its centre and corners), or null when its centre is off the terrain. */
function groundUnder(p: MapPrimitive, ground: (x: number, z: number) => number | null): number | null {
  if (ground(p.pos[0], p.pos[2]) === null) return null;
  let g = Infinity;
  for (const [x, z] of [[p.pos[0], p.pos[2]] as [number, number], ...footprint(p)]) {
    const v = ground(x, z);
    if (v !== null) g = Math.min(g, v);
  }
  return g;
}

// ------------------------------------------------------------------ foot runs

export interface FootRun {
  /** Ends of the run along the wall's foot (x, z). */
  a: [number, number];
  b: [number, number];
  /** Height of the floor in front of the wall. */
  y: number;
  /** Index of that floor piece (of the run's first sample). */
  index: number;
}

export interface FootOptions {
  /** Floor heights robots use. */
  levels: readonly number[];
  /** How far in front of the wall the floor is looked for (default 1.4 m). */
  offset?: number;
  /** Sampling step (default 1 m). */
  step?: number;
  /** No foot outside these bounds. */
  bounds?: MapBounds;
  /** Pieces not to stand a foot on (pieces that open with a room's cutaway). */
  skip?: (index: number) => boolean;
  /** Only floors whose top is at or below this height (the wall's own foot: the street and the pits, not the roofs). */
  maxTop?: number;
}

/** Whether (x, z) lies in a piece's footprint (turned with rotY; cylinders round; prisms and convex pieces by their outline). */
export function inFootprint(p: MapPrimitive, x: number, z: number, margin = 0): boolean {
  if (hasOutline(p)) return containsXZ(p, x, z, margin);
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const dx = x - p.pos[0];
  const dz = z - p.pos[2];
  const c = Math.cos(a);
  const s = Math.sin(a);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  if (p.kind === 'cylinder') return Math.hypot(lx, lz) <= p.size[0] / 2 + margin;
  return Math.abs(lx) <= p.size[0] / 2 + margin && Math.abs(lz) <= p.size[2] / 2 + margin;
}

/**
 * The floor in front of a wall face (segment a → b, `n` toward the floor), as runs of one
 * height: at each sample `offset` m out, the highest solid there (at or below `maxTop`); a run
 * where that top is a floor level (the street, a pit floor, a roof robots use) and nothing
 * stands on it within 1.5 m. Nothing where a ramp, a mass or anything else off the levels
 * stands there, or outside the bounds.
 */
export function footRuns(prims: readonly MapPrimitive[], seg: { a: [number, number]; b: [number, number]; n: [number, number] }, opts: FootOptions): FootRun[] {
  const off = opts.offset ?? 1.4;
  const L = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
  const n = Math.max(1, Math.round(L / (opts.step ?? 1)));
  const at = (t: number): [number, number] => [seg.a[0] + (seg.b[0] - seg.a[0]) * t, seg.a[1] + (seg.b[1] - seg.a[1]) * t];
  const bd = opts.bounds;
  const probe = (x: number, z: number): { y: number; i: number } | null => {
    if (bd && (x < bd.minX - 1e-6 || x > bd.maxX + 1e-6 || z < bd.minZ - 1e-6 || z > bd.maxZ + 1e-6)) return null;
    const maxTop = opts.maxTop ?? Infinity;
    const here = prims.flatMap((p, i) => (p.solid !== false && inFootprint(p, x, z) ? [i] : []));
    let best = -1;
    let top = -Infinity;
    for (const i of here) {
      const p = prims[i]!;
      const t = p.pos[1] + p.size[1] / 2;
      if (t <= maxTop + 1e-6 && t > top) {
        top = t;
        best = i;
      }
    }
    if (best < 0 || prims[best]!.kind === 'ramp' || !onLevel(top, opts.levels) || opts.skip?.(best)) return null;
    // something standing on that floor (a mass, a wall, a ramp's foot)
    for (const i of here) {
      const p = prims[i]!;
      if (i !== best && p.pos[1] + p.size[1] / 2 > top + 0.3 && p.pos[1] - p.size[1] / 2 < top + 1.5) return null;
    }
    return { y: top, i: best };
  };
  const out: FootRun[] = [];
  let start = -1;
  let cur: { y: number; i: number } | null = null;
  const flush = (end: number): void => {
    if (start >= 0 && cur) out.push({ a: at(start / n), b: at(end / n), y: cur.y, index: cur.i });
    start = -1;
    cur = null;
  };
  for (let k = 0; k < n; k++) {
    const [x, z] = at((k + 0.5) / n);
    const v = probe(x + seg.n[0] * off, z + seg.n[1] * off);
    if (!v || (cur && Math.abs(v.y - cur.y) > 1e-6)) flush(k);
    if (v && start < 0) {
      start = k;
      cur = v;
    }
  }
  flush(n);
  return out;
}

// ------------------------------------------------------------------ out-of-bounds footprints

export interface Face {
  a: [number, number];
  b: [number, number];
  /** Outward normal (x, z), unit length. */
  n: [number, number];
}

type Rect = { minX: number; maxX: number; minZ: number; maxZ: number };

/** Footprint outline of a box (its four corners, turned with rotY), a cylinder (32 sides), a prism or convex piece (its outline). */
export function footprint(p: MapPrimitive): [number, number][] {
  if (hasOutline(p)) return footprintOf(p);
  if (p.kind === 'cylinder') {
    const r = p.size[0] / 2;
    return Array.from({ length: 32 }, (_, i) => {
      const t = (i / 32) * Math.PI * 2;
      return [p.pos[0] + Math.sin(t) * r, p.pos[2] + Math.cos(t) * r] as [number, number];
    });
  }
  const [sx, , sz] = p.size;
  return [boxPoint(p, -sx / 2, -sz / 2), boxPoint(p, sx / 2, -sz / 2), boxPoint(p, sx / 2, sz / 2), boxPoint(p, -sx / 2, sz / 2)];
}

/** Area of a simple polygon (x, z). */
export function polygonArea(poly: readonly [number, number][]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

/**
 * An out-of-bounds piece's footprint cut at `rect` (the arena wall's outer face, so nothing
 * sticks out past the wall in an overview), and its faces: every edge of the cut footprint
 * except those lying along the rectangle (the cut itself), with outward normals.
 */
export function outOfBoundsFaces(p: MapPrimitive, rect: Rect): { poly: [number, number][]; faces: Face[] } {
  const poly = clipToRect(footprint(p), rect);
  const cx = poly.reduce((s, q) => s + q[0], 0) / Math.max(1, poly.length);
  const cz = poly.reduce((s, q) => s + q[1], 0) / Math.max(1, poly.length);
  const onLine = (u: number, v: number, w: number): boolean => Math.abs(u - w) < 1e-6 && Math.abs(v - w) < 1e-6;
  const faces: Face[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    if (onLine(a[0], b[0], rect.minX) || onLine(a[0], b[0], rect.maxX) || onLine(a[1], b[1], rect.minZ) || onLine(a[1], b[1], rect.maxZ)) continue;
    let n: [number, number] = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    if (n[0] * ((a[0] + b[0]) / 2 - cx) + n[1] * ((a[1] + b[1]) / 2 - cz) < 0) n = [-n[0], -n[1]];
    faces.push({ a, b, n });
  }
  return { poly, faces };
}

// ------------------------------------------------------------------ drop edges and pit walls

export interface DropEdge {
  /** Ends of the edge (x, z), at the top of the floor piece. */
  a: [number, number];
  b: [number, number];
  /** Outward normal (x, z): toward the drop. */
  n: [number, number];
  /** Floor height (top of the piece). */
  top: number;
  /** Bottom of the floor piece (its face runs from here to `top`). */
  bottom: number;
  /** Height of the floor beside the drop (an edge with nothing below it, the map's outer rim, is no drop). */
  below: number;
  /** Index of the floor piece in the primitive list. */
  index: number;
}

export interface DropOptions {
  /** Floor heights robots use (a piece is a floor when its top is within 0.3 m of one). */
  levels: readonly number[];
  /** Smallest height difference that counts as a drop (default 1 m). */
  minDrop?: number;
  /** Sampling step along an edge (default 1 m: the maps are built on whole metres). */
  step?: number;
  /** Narrowest floor piece (default 2.5 m: walls and parapets are not floors). */
  minWidth?: number;
  /** pitWalls: only floors whose top is at or below this height (sunk floors: -2). */
  maxTop?: number;
}

const TOL = 0.3;

interface Box {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  bottom: number;
  top: number;
}

function boxOf(p: MapPrimitive): Box | null {
  const r = ((p.rotY ?? 0) % 180 + 180) % 180;
  // (prisms and convex pieces are no boxes, whatever their turn: like diagonal boxes, they take no part)
  if (p.kind === 'cylinder' || hasOutline(p)) return null;
  // ramps: their footprint (turned by quarter turns only)
  const [sx, sz] = r === 90 ? [p.size[2], p.size[0]] : r === 0 ? [p.size[0], p.size[2]] : [NaN, NaN];
  if (Number.isNaN(sx)) return null;
  return { x0: p.pos[0] - sx / 2, x1: p.pos[0] + sx / 2, z0: p.pos[2] - sz / 2, z1: p.pos[2] + sz / 2, bottom: p.pos[1] - p.size[1] / 2, top: p.pos[1] + p.size[1] / 2 };
}

const inside = (b: Box, x: number, z: number): boolean => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1;

/** Drop edges of every floor piece (see the file header). */
export function dropEdges(prims: readonly MapPrimitive[], opts: DropOptions): DropEdge[] {
  const minDrop = opts.minDrop ?? 1;
  const solids = solidBoxes(prims);
  const out: DropEdge[] = [];
  for (const s of floorsOf(solids, opts)) {
    const top = s.b.top;
    /** What lies just outside the edge at (x, z): null when it is no drop, else the floor height below. */
    const probe = (x: number, z: number): number | null => {
      let below = -Infinity;
      for (const o of solids) {
        if (o === s || !inside(o.b, x, z)) continue;
        if (o.ramp) return null; // a ramp meets the floor here
        if (Math.abs(o.b.top - top) <= TOL) return null; // the floor carries on
        if (o.b.top > top + TOL && o.b.bottom < top + 1.5) return null; // something stands on the edge
        if (o.b.top < top - TOL) below = Math.max(below, o.b.top);
      }
      return below > -Infinity && top - below >= minDrop ? below : null;
    };
    eachRun(s.b, opts.step ?? 1, probe, (a, b, n, below) => out.push({ a, b, n, top, bottom: s.b.bottom, below, index: s.i }));
  }
  return out;
}

export interface PitWall {
  /** Ends of the wall's foot (x, z), on the floor it rises from. */
  a: [number, number];
  b: [number, number];
  /** From the floor into the wall. */
  n: [number, number];
  /** The floor the wall rises from. */
  top: number;
  /** Top of the wall (the street around the pit). */
  wallTop: number;
  /** Index of the floor piece. */
  index: number;
}

/**
 * Pit walls: the faces of the ground that rise round a sunk floor (the ground pieces reach
 * below the floor they surround; a building standing on a floor does not). Found from the sunk
 * floor's side, so a wall under a slab that roofs the pit (an underpass) counts too; where a
 * ramp leaves the pit there is none.
 */
export function pitWalls(prims: readonly MapPrimitive[], opts: DropOptions): PitWall[] {
  const minDrop = opts.minDrop ?? 1;
  const solids = solidBoxes(prims);
  const out: PitWall[] = [];
  for (const s of floorsOf(solids, opts)) {
    const top = s.b.top;
    if (top > (opts.maxTop ?? Infinity)) continue;
    eachRun(s.b, opts.step ?? 1, (x, z, n) => {
      // a ramp running up the wall from inside the pit
      if (solids.some((o) => o.ramp && inside(o.b, x - n[0], z - n[1]))) return null;
      let wallTop: number | null = null;
      for (const o of solids) {
        if (o === s || !inside(o.b, x, z)) continue;
        if (o.ramp) return null;
        if (o.b.bottom < top - 0.5 && o.b.top >= top + minDrop) wallTop = Math.max(wallTop ?? -Infinity, o.b.top);
      }
      return wallTop;
    }, (a, b, n, wallTop) => out.push({ a, b, n, top, wallTop, index: s.i }));
  }
  return out;
}

type Solid = { i: number; b: Box; ramp: boolean };

function solidBoxes(prims: readonly MapPrimitive[]): Solid[] {
  const solids: Solid[] = [];
  prims.forEach((p, i) => {
    if (p.solid === false) return;
    const b = boxOf(p);
    if (b) solids.push({ i, b, ramp: p.kind === 'ramp' });
  });
  return solids;
}

/** Floor pieces: boxes at least `minWidth` wide whose top is at one of the levels. */
function floorsOf(solids: Solid[], opts: DropOptions): Solid[] {
  const minWidth = opts.minWidth ?? 2.5;
  return solids.filter((s) => !s.ramp && Math.min(s.b.x1 - s.b.x0, s.b.z1 - s.b.z0) >= minWidth - 1e-6 && opts.levels.some((l) => Math.abs(s.b.top - l) <= TOL));
}

/**
 * Walk the four top edges of box `b` in `step` m samples; `probe` looks 0.5 m outside each
 * sample and returns a value (or null for none); consecutive samples with the same value are
 * emitted as one run.
 */
function eachRun(b: Box, step: number, probe: (x: number, z: number, n: [number, number]) => number | null, emit: (a: [number, number], b: [number, number], n: [number, number], v: number) => void): void {
  const edges: { a: [number, number]; b: [number, number]; n: [number, number] }[] = [
    { a: [b.x0, b.z0], b: [b.x1, b.z0], n: [0, -1] },
    { a: [b.x1, b.z0], b: [b.x1, b.z1], n: [1, 0] },
    { a: [b.x1, b.z1], b: [b.x0, b.z1], n: [0, 1] },
    { a: [b.x0, b.z1], b: [b.x0, b.z0], n: [-1, 0] },
  ];
  for (const e of edges) {
    const L = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    const n = Math.max(1, Math.round(L / step));
    const at = (t: number): [number, number] => [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
    let start = -1;
    let runV = 0;
    const flush = (end: number): void => {
      if (start < 0) return;
      emit(at(start / n), at(end / n), e.n, runV);
      start = -1;
    };
    for (let k = 0; k < n; k++) {
      const [x, z] = at((k + 0.5) / n);
      const v = probe(x + e.n[0] * 0.5, z + e.n[1] * 0.5, e.n);
      if (v === null || (start >= 0 && v !== runV)) flush(k);
      if (v !== null && start < 0) {
        start = k;
        runV = v;
      }
    }
    flush(n);
  }
}

export interface BoxFace {
  /** Outward normal (x, z), unit length. */
  n: [number, number];
  /** Length of the face along the ground. */
  len: number;
  /** Centre of the face's foot (x, z). */
  c: [number, number];
  /** The normal as a heading in degrees (0 = +z, 90 = +x): the yaw to place dressing on the face. */
  yaw: number;
}

/**
 * A point given in a box primitive's own frame (lx along its size[0], lz along its size[2],
 * from its centre) in world x, z, with the piece's rotY (rotY 90 turns local +Z to +x).
 */
export function boxPoint(p: MapPrimitive, lx: number, lz: number): [number, number] {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p.pos[0] + lx * c + lz * s, p.pos[2] - lx * s + lz * c];
}

/** The four side faces of a box primitive, turned with its rotY. */
export function boxFaces(p: MapPrimitive): BoxFace[] {
  const [sx, , sz] = p.size;
  const face = (lx: number, lz: number, len: number): BoxFace => {
    const c = boxPoint(p, lx, lz);
    const o = boxPoint(p, 0, 0);
    const d = Math.hypot(c[0] - o[0], c[1] - o[1]);
    const n: [number, number] = [(c[0] - o[0]) / d, (c[1] - o[1]) / d];
    return { n, len, c, yaw: (Math.atan2(n[0], n[1]) * 180) / Math.PI };
  };
  return [face(0, -sz / 2, sx), face(0, sz / 2, sx), face(-sx / 2, 0, sz), face(sx / 2, 0, sz)];
}

/**
 * The highest ordinary floor (the nav grid's NAV_MAX_FLOOR; kept as a number here so this file stays
 * free of the sim). Anything a map puts robots on above it is a roof marked `roofFloor`, dressed
 * by its theme: it is no floor level, or every 9 m mass would turn from a building into a block.
 */
export const TOP_FLOOR_LEVEL = 7;

/**
 * Floor heights robots use: where the map puts spawns, pick-ups, perches, pad landings and lift
 * tops (whole metres, lowest first), up to TOP_FLOOR_LEVEL.
 */
export function floorLevels(map: Pick<MapDef, 'spawns' | 'pickups'> & Partial<Pick<MapDef, 'perches' | 'jumpPads' | 'elevators'>>, onGround?: (p: Vec3) => boolean): number[] {
  const pts: Vec3[] = [
    ...map.spawns.red,
    ...map.spawns.blue,
    ...map.pickups,
    ...(map.perches ?? []),
    ...(map.jumpPads ?? []).flatMap((j) => [j.pos, j.target]),
    ...(map.elevators ?? []).flatMap((e): Vec3[] => [e.pos, [e.pos[0], e.pos[1] + e.rise, e.pos[2]]]),
  ];
  // (a lift's low stop on the ground is ground; its top stop is a level)
  const ys = pts.filter((p) => !onGround?.(p)).map((p) => p[1]);
  return [...new Set(ys.map((y) => Math.round(y)))].filter((y) => y <= TOP_FLOOR_LEVEL).sort((a, b) => a - b);
}
