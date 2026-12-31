// Terrain feature kit (issue #92): shape a map's heightfield (MapDef.terrain, issue #89) in code,
// from a list of features applied in order, instead of typing heights.
//
// Determinism (terrain.ts): every field here uses only + − × ÷ and Math.sqrt / floor / abs /
// min / max (and integer Math.imul in the noise hash), all exactly rounded in every engine, so the
// baked heights are the same bytes on the page, the server and worker threads. Slopes are written
// as grades (rise per metre), never as angles. Do not reach for Math.sin, Math.pow, Math.hypot or
// Math.exp in a feature or a custom field.

import type { MaterialTag } from './types';
import type { TerrainDef } from './terrain';

/** A height field: world xz → metres. */
export type Field = (x: number, z: number) => number;
/** A world xz point. */
export type XZ = readonly [number, number];

/**
 * How a feature meets the ground made by the features before it:
 * raise = the higher of the two, carve = the lower, add = their sum,
 * level = the ground pulled to the feature's level (bench, flatten).
 *
 * Raises and carves mirror each other: a raise is a top (a plateau's, a ridge's crest) whose
 * sides fall at their grade until they meet the ground; a carve is a bed whose sides rise at
 * their grade until they meet the ground. Neither touches ground beyond that. So order matters
 * where they overlap: a later carve cuts into an earlier raise (a wash through a hill), a later
 * raise stands in an earlier carve (a hill in a hollow). Put cuts first unless they should cut.
 */
export type FeatureMode = 'raise' | 'carve' | 'add' | 'level';

export interface Feature {
  readonly mode: FeatureMode;
  /** The feature's own height at world xz (for level features, the level). */
  readonly height: Field;
  /** The ground after this feature, from the ground before it. */
  readonly apply: (ground: number, x: number, z: number) => number;
}

/**
 * The profile of a raised side: 'linear' falls at exactly its grade until it meets the ground
 * (measured play: nav and drive times read the grade); 'smooth' eases out of the top and into
 * `base` (a cubic, its steepest point at the grade given, so it is half as wide again as a linear
 * side down to `base`) and stops there: below `base` it leaves the ground alone, so set `base` to
 * the height of the ground round it (lower ground leaves a step at the foot).
 */
export type Edge = 'linear' | 'smooth';

function feature(mode: Exclude<FeatureMode, 'level'>, height: Field): Feature {
  const apply =
    mode === 'raise'
      ? (g: number, x: number, z: number) => Math.max(g, height(x, z))
      : mode === 'carve'
        ? (g: number, x: number, z: number) => Math.min(g, height(x, z))
        : (g: number, x: number, z: number) => g + height(x, z);
  return { mode, height, apply };
}

/**
 * Height `run` metres out from the edge of a top at `top` down a side falling at `grade` (see
 * Edge): −Infinity (no effect on the ground) past the foot of a smooth side.
 */
function side(run: number, top: number, base: number, grade: number, edge: Edge): number {
  if (!(run > 0)) return top;
  if (edge === 'linear') return top - grade * run;
  const span = top - base;
  const t = (grade * run) / (1.5 * span);
  if (!(t < 1)) return -Infinity;
  return top - span * t * t * (3 - 2 * t);
}

function checkSmooth(what: string, edge: Edge, top: number, base: number): void {
  if (edge === 'smooth' && !(top > base)) throw new Error(`terrainKit: a smooth ${what} needs its top (${top}) above its base (${base})`);
}

function checkGrade(what: string, grade: number): void {
  if (!(grade > 0 && Number.isFinite(grade))) throw new Error(`terrainKit: ${what} needs a grade > 0 (got ${grade})`);
}

/**
 * Signed distance from world xz to a polyline whose first and last legs run on past its ends:
 * positive on its left, seen along it from above with +z drawn up (north). Off a joint the side
 * is read across the bisector of the two legs.
 */
function sideDistance(line: readonly XZ[], x: number, z: number): number {
  const last = line.length - 2;
  let best = Infinity;
  let sign = 1;
  for (let i = 0; i <= last; i++) {
    const [ax, az] = line[i]!;
    const [bx, bz] = line[i + 1]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    let joint = -1;
    if (i > 0 && t < 0) {
      t = 0;
      joint = i;
    } else if (i < last && t > 1) {
      t = 1;
      joint = i + 1;
    }
    const px = x - (ax + t * dx);
    const pz = z - (az + t * dz);
    const d2 = px * px + pz * pz;
    if (!(d2 < best)) continue;
    best = d2;
    if (joint < 0) {
      sign = dx * (z - az) - dz * (x - ax) >= 0 ? 1 : -1;
    } else {
      // At a joint: the side of the bisector of the two legs' left normals.
      const [px0, pz0] = line[joint - 1]!;
      const [jx, jz] = line[joint]!;
      const [nx1, nz1] = line[joint + 1]!;
      const l0 = Math.sqrt((jx - px0) * (jx - px0) + (jz - pz0) * (jz - pz0));
      const l1 = Math.sqrt((nx1 - jx) * (nx1 - jx) + (nz1 - jz) * (nz1 - jz));
      const nx = -(jz - pz0) / l0 - (nz1 - jz) / l1;
      const nz = (jx - px0) / l0 + (nx1 - jx) / l1;
      sign = nx * (x - jx) + nz * (z - jz) >= 0 ? 1 : -1;
    }
  }
  return sign * Math.sqrt(best);
}

function checkLine(what: string, line: readonly XZ[], min: number): void {
  if (line.length < min) throw new Error(`terrainKit: ${what} needs at least ${min} point${min > 1 ? 's' : ''}`);
  for (let i = 1; i < line.length; i++) {
    if (line[i]![0] === line[i - 1]![0] && line[i]![1] === line[i - 1]![1]) throw new Error(`terrainKit: ${what} repeats point ${i}`);
  }
}

/**
 * A bank (a shelf's edge, a terrace, an escarpment): level at `top` behind `line` (its crest, a
 * polyline whose end legs run on past its ends), falling at `grade` toward the side of the point
 * `toward` until it meets the ground (Edge). Raises the ground. (To cut a channel's bank down
 * into higher ground, use wash: its sides rise at their grade until they meet the ground.)
 */
export function bank(o: { line: readonly XZ[]; top: number; grade: number; toward: XZ; edge?: Edge; base?: number }): Feature {
  checkLine('bank line', o.line, 2);
  checkGrade('bank', o.grade);
  const towardSide = sideDistance(o.line, o.toward[0], o.toward[1]);
  if (towardSide === 0) throw new Error('terrainKit: bank `toward` lies on its line');
  const flip = towardSide > 0 ? 1 : -1;
  const edge = o.edge ?? 'linear';
  const base = o.base ?? 0;
  checkSmooth('bank', edge, o.top, base);
  return feature('raise', (x, z) => side(flip * sideDistance(o.line, x, z), o.top, base, o.grade, edge));
}

/** An outline on the ground: an axis-aligned rectangle, or a polygon (its points in order, either way round). */
export type Shape = { readonly min: XZ; readonly max: XZ } | readonly XZ[];

const isPolygon = (shape: Shape): shape is readonly XZ[] => Array.isArray(shape);

/** Distance from world xz to a segment. */
function segmentDistance(ax: number, az: number, bx: number, bz: number, x: number, z: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
  const px = x - (ax + t * dx);
  const pz = z - (az + t * dz);
  return Math.sqrt(px * px + pz * pz);
}

/** Distance from world xz to a path (a point, or a polyline with round ends). */
function pathDistance(path: readonly XZ[], x: number, z: number): number {
  if (path.length === 1) return segmentDistance(path[0]![0], path[0]![1], path[0]![0], path[0]![1], x, z);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) best = Math.min(best, segmentDistance(path[i - 1]![0], path[i - 1]![1], path[i]![0], path[i]![1], x, z));
  return best;
}

/** Distance from world xz out of a shape: 0 inside it and on its edge. */
export function shapeDistance(shape: Shape, x: number, z: number): number {
  if (!isPolygon(shape)) {
    const dx = Math.max(shape.min[0] - x, 0, x - shape.max[0]);
    const dz = Math.max(shape.min[1] - z, 0, z - shape.max[1]);
    return dx === 0 ? dz : dz === 0 ? dx : Math.sqrt(dx * dx + dz * dz);
  }
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [ax, az] = shape[j]!;
    const [bx, bz] = shape[i]!;
    if (az > z !== bz > z && x < ax + ((z - az) * (bx - ax)) / (bz - az)) inside = !inside;
    best = Math.min(best, segmentDistance(ax, az, bx, bz, x, z));
  }
  return inside ? 0 : best;
}

function checkShape(what: string, shape: Shape): void {
  if (isPolygon(shape)) checkLine(what, shape, 3);
  else if (!(shape.min[0] < shape.max[0] && shape.min[1] < shape.max[1])) throw new Error(`terrainKit: ${what} rectangle has min ≥ max`);
}

/**
 * A plateau (a mesa, a mound, a raised yard): flat at `height` over `shape` (a rectangle or any
 * polygon), its sides falling at `grade` by the distance out of the shape (round outside its
 * corners) until they meet the ground (Edge; linear by default).
 */
export function plateau(o: { shape: Shape; height: number; grade: number; base?: number; edge?: Edge }): Feature {
  checkShape('plateau', o.shape);
  checkGrade('plateau', o.grade);
  const base = o.base ?? 0;
  const edge = o.edge ?? 'linear';
  checkSmooth('plateau', edge, o.height, base);
  return feature('raise', (x, z) => side(shapeDistance(o.shape, x, z), o.height, base, o.grade, edge));
}

/** A round hill at `at`: flat out to radius `top` (default 0), its side falling at `grade` (Edge; smooth by default, easing into `base`, default 0). */
export function hill(o: { at: XZ; height: number; grade: number; top?: number; base?: number; edge?: Edge }): Feature {
  return ridge({ path: [o.at], height: o.height, grade: o.grade, top: 2 * (o.top ?? 0), base: o.base, edge: o.edge });
}

/** A ridge: a crest at `height` along `path`, `top` metres wide (default 0), its sides falling at `grade` (Edge; smooth by default, easing into `base`, default 0); round ends. */
export function ridge(o: { path: readonly XZ[]; height: number; grade: number; top?: number; base?: number; edge?: Edge }): Feature {
  checkLine('ridge path', o.path, 1);
  checkGrade('ridge', o.grade);
  const half = (o.top ?? 0) / 2;
  const base = o.base ?? 0;
  const edge = o.edge ?? 'smooth';
  checkSmooth('ridge', edge, o.height, base);
  return feature('raise', (x, z) => side(pathDistance(o.path, x, z) - half, o.height, base, o.grade, edge));
}

/** The nearest point of a path to world xz: its distance, and how far along the path it lies as a fraction 0..1. */
function pathNearest(path: readonly XZ[], x: number, z: number): { d: number; along: number } {
  if (path.length === 1) return { d: pathDistance(path, x, z), along: 0 };
  let best = Infinity;
  let at = 0;
  let run = 0;
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1]!;
    const [bx, bz] = path[i]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const len = Math.sqrt(len2);
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2));
    const px = x - (ax + t * dx);
    const pz = z - (az + t * dz);
    const d2 = px * px + pz * pz;
    if (d2 < best) {
      best = d2;
      at = run + t * len;
    }
    run += len;
  }
  return { d: Math.sqrt(best), along: at / run };
}

/**
 * A wash (a dry channel, a river bed): a flat bed `width` metres wide cut along `path`, at height
 * `bed` (or sloping from `bed[0]` at the path's start to `bed[1]` at its end), its sides rising
 * at `grade` until they meet the ground. Round ends. Carves the ground.
 */
export function wash(o: { path: readonly XZ[]; bed: number | readonly [number, number]; width: number; grade: number }): Feature {
  checkLine('wash path', o.path, 1);
  checkGrade('wash', o.grade);
  if (!(o.width >= 0)) throw new Error(`terrainKit: wash width ${o.width}`);
  const [b0, b1] = typeof o.bed === 'number' ? [o.bed, o.bed] : o.bed;
  if (b0 !== b1 && o.path.length < 2) throw new Error('terrainKit: a sloping wash bed needs a path of two points or more');
  const half = o.width / 2;
  return feature('carve', (x, z) => {
    const { d, along } = pathNearest(o.path, x, z);
    return b0 + (b1 - b0) * along + o.grade * Math.max(0, d - half);
  });
}

/** A round hollow (a bowl): flat at `bed` out to `radius` (default 0) round `at`, its side rising at `grade` until it meets the ground. */
export function hollow(o: { at: XZ; bed: number; grade: number; radius?: number }): Feature {
  return wash({ path: [o.at], bed: o.bed, width: 2 * (o.radius ?? 0), grade: o.grade });
}

/**
 * A bench (a pad, a terrace): the ground over `shape` set to `y`, and round it pulled toward `y`
 * by no more than `grade` per metre out (cut where it is higher, filled where it is lower), so
 * the pad meets the land in slopes of that grade. For a building, a lift, a flag stand.
 */
export function bench(o: { shape: Shape; y: number; grade: number }): Feature {
  checkShape('bench', o.shape);
  checkGrade('bench', o.grade);
  return {
    mode: 'level',
    height: () => o.y,
    apply: (g, x, z) => {
      const reach = o.grade * shapeDistance(o.shape, x, z);
      return Math.min(o.y + reach, Math.max(o.y - reach, g));
    },
  };
}

/** The ground over `shape` set to `y` (edges included), nothing round it: a hard step at its edge. Prefer bench where robots cross the edge. */
export function flatten(o: { shape: Shape; y: number }): Feature {
  checkShape('flatten', o.shape);
  return { mode: 'level', height: () => o.y, apply: (g, x, z) => (shapeDistance(o.shape, x, z) === 0 ? o.y : g) };
}

/** Lattice value in [−1, 1] for an integer cell and seed (integer hash: exact in every engine). */
function lattice(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483647.5 - 1;
}

/** Value noise in [−1, 1] with cells of `scale` metres, eased between lattice points. */
function valueNoise(x: number, z: number, scale: number, seed: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u0 = fx - ix;
  const v0 = fz - iz;
  const u = u0 * u0 * (3 - 2 * u0);
  const v = v0 * v0 * (3 - 2 * v0);
  const a = lattice(ix, iz, seed);
  const b = lattice(ix + 1, iz, seed);
  const c = lattice(ix, iz + 1, seed);
  const d = lattice(ix + 1, iz + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Seeded noise added to the ground: within ±`amplitude` metres, features about `scale` metres
 * across; each further octave half the size and half the weight (so each adds about as much
 * slope as the first). Its steepest grade along an axis is at most 3 × amplitude / scale with one
 * octave, 4× with two, about 5× with three, and up to 1.4 times that on a diagonal: keep it gentle
 * and put it before the features whose grades matter (a later plateau, bank or bench overrides it
 * where it rises above it).
 */
export function noise(o: { seed: number; amplitude: number; scale: number; octaves?: number }): Feature {
  const octaves = o.octaves ?? 1;
  if (!(Number.isInteger(octaves) && octaves >= 1 && octaves <= 8)) throw new Error(`terrainKit: noise octaves ${octaves}`);
  if (!(o.scale > 0 && o.amplitude >= 0)) throw new Error('terrainKit: noise needs scale > 0 and amplitude ≥ 0');
  let total = 0;
  for (let k = 0, w = 1; k < octaves; k++, w /= 2) total += w;
  return feature('add', (x, z) => {
    let sum = 0;
    for (let k = 0, w = 1, s = o.scale; k < octaves; k++, w /= 2, s /= 2) sum += w * valueNoise(x, z, s, o.seed + k * 1013);
    return (o.amplitude * sum) / total;
  });
}

/**
 * Where two or more raises all stand: the lowest of them (a shelf with a different grade on each
 * side, from two banks). Raises only: a raise's field means nothing to a carve (past a smooth
 * side's foot it is −Infinity, "no effect", which a carve would take as a bottomless cut).
 */
export function intersect(...features: Feature[]): Feature {
  if (features.length < 2 || features.some((f) => f.mode !== 'raise')) throw new Error('terrainKit: intersect takes two or more raise features');
  const fields = features.map((f) => f.height);
  return feature('raise', (x, z) => {
    let h = Infinity;
    for (const f of fields) h = Math.min(h, f(x, z));
    return h;
  });
}

/** A feature from a field of your own (keep to the determinism rule at the top of this file; a raise may return −Infinity for "no effect"). */
export const custom = (mode: Exclude<FeatureMode, 'level'>, height: Field): Feature => feature(mode, height);

/** The vertex grid of a terrain (TerrainDef's origin, cell, cols and rows). */
export interface TerrainGrid {
  origin: [number, number];
  cell: number;
  cols: number;
  rows: number;
}

/** A grid of `cell`-metre cells over `bounds` and `margin` metres past them (under the arena walls). */
export function terrainGrid(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, cell = 2, margin = 2): TerrainGrid {
  const cols = (bounds.maxX - bounds.minX + 2 * margin) / cell;
  const rows = (bounds.maxZ - bounds.minZ + 2 * margin) / cell;
  if (!(Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && rows >= 1)) {
    throw new Error(`terrainKit: bounds plus ${margin} m each side are not a whole number of cells of ${cell} m`);
  }
  return { origin: [bounds.minX - margin, bounds.minZ - margin], cell, cols, rows };
}

/**
 * The heights of the features over a grid, applied in order to ground at `base`, as float32:
 * vertex (c, r) at r * (cols + 1) + c. The same bytes on every run, in every engine. (Not rounded
 * to a coarser step: a 1/256 m step bent Terrain Lab's 40.4° cliff to 40.35° and robots stopped
 * sliding off it; Rapier slides from 40°. Exact grades matter more than a smaller file.)
 */
export function bakeFeatures(grid: TerrainGrid, features: readonly Feature[], base = 0): Float32Array {
  const { origin, cell, cols, rows } = grid;
  const out = new Float32Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) {
    const z = origin[1] + r * cell;
    for (let c = 0; c <= cols; c++) {
      const x = origin[0] + c * cell;
      let h = base;
      for (const f of features) h = f.apply(h, x, z);
      out[r * (cols + 1) + c] = h;
    }
  }
  return out;
}

/**
 * A map's terrain from a list of features (MapDef.terrain). The heights are baked once, the first
 * time anything reads them (bakeTerrain, cached; in practice when the map is registered and its
 * ground points are snapped onto it). `hash` pins terrainHash of the baked heights: the tests
 * bake every map's terrain here and in a worker thread and hold both to it, so any change to the
 * ground (or to how it bakes) shows in the map's own diff.
 */
export function defineTerrain(o: {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  features: readonly Feature[];
  /** Ground height before the first feature (default 0). */
  base?: number;
  /** Cell size, metres (default 2). */
  cell?: number;
  /** How far the grid reaches past the bounds, metres (default 2: under the arena walls). */
  margin?: number;
  material?: MaterialTag;
  hash?: string;
}): TerrainDef {
  const grid = terrainGrid(o.bounds, o.cell, o.margin);
  const features = [...o.features];
  return { ...grid, heights: () => bakeFeatures(grid, features, o.base ?? 0), material: o.material ?? 'terrain', ...(o.hash ? { hash: o.hash } : {}) };
}
