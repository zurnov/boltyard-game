// Heightfield terrain (issue #89): natural ground under a map's primitives. A map declares a
// grid of heights (MapDef.terrain); the sim builds one Rapier collider from it (a trimesh), the
// nav grid samples it like any other floor (with a slope rule instead of the 0.45 m step rule),
// and tools and the client sample it here.
//
// Determinism: the heights are baked once per map into a Float32Array that every side (page,
// server, worker threads) builds from the same code, so they are the same bytes everywhere
// (terrainHash). A bake function must use only + − × ÷ and Math.sqrt / Math.floor / Math.abs /
// Math.min / Math.max (exactly rounded in every engine): Math.sin, Math.exp, Math.pow and the
// like may differ in the last bit between browsers.
//
// The sampler interpolates on the same triangles the collider is made of (sim/physics.ts, one
// trimesh): every cell is split along its diagonal from the (+x, −z) corner to the (−x, +z)
// corner (the split Rapier's own heightfield uses too). So a height read here is the height a
// downward ray finds on the collider.

import type { Team, Vec3 } from '../types';
import type { MapDef, MapPrimitive, MaterialTag } from './types';

/** A rectangle of terrain levelled to one height at bake time (under a building, a lift). */
export interface TerrainFlatten {
  /** World xz corners; every vertex inside (edges included) takes height `y`. */
  min: [number, number];
  max: [number, number];
  y: number;
}

export interface TerrainDef {
  /** World xz of vertex (column 0, row 0); columns run along +x, rows along +z. */
  origin: [number, number];
  /** Spacing of the vertices, metres. */
  cell: number;
  /** Cells along x (cols + 1 vertices). */
  cols: number;
  /** Cells along z (rows + 1 vertices). */
  rows: number;
  /**
   * Heights of the (rows + 1) × (cols + 1) vertices, row by row: vertex (c, r) at
   * `r * (cols + 1) + c`. A function is called once, at bake time (see the determinism rule above).
   */
  heights: Float32Array | (() => Float32Array);
  /** Surface tag for the client (default 'terrain'). */
  material?: MaterialTag;
  /** Rectangles levelled at bake time, applied in order. */
  flatten?: TerrainFlatten[];
  /**
   * Issue #92: the terrainHash the baked heights must have (a pin, written next to the ground it
   * pins). Tests hold every map's terrain to it, baked in the test thread and in a worker thread.
   */
  hash?: string;
}

export interface BakedTerrain {
  readonly origin: readonly [number, number];
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  /** Final heights, same layout as TerrainDef.heights. */
  readonly heights: Float32Array;
  /** Lowest and highest vertex. */
  readonly min: number;
  readonly max: number;
}

const baked = new WeakMap<TerrainDef, BakedTerrain>();

/** The heights of a terrain, baked once per definition (cached). Throws on a malformed grid. */
export function bakeTerrain(def: TerrainDef): BakedTerrain {
  const hit = baked.get(def);
  if (hit) return hit;
  const { cols, rows, cell } = def;
  if (!(Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && rows >= 1 && cell > 0)) {
    throw new Error(`terrain: bad grid ${cols} × ${rows} cells of ${cell} m`);
  }
  const src = typeof def.heights === 'function' ? def.heights() : def.heights;
  const n = (cols + 1) * (rows + 1);
  if (src.length !== n) throw new Error(`terrain: ${src.length} heights for ${cols + 1} × ${rows + 1} vertices`);
  const heights = new Float32Array(src);
  for (const f of def.flatten ?? []) {
    for (let r = 0; r <= rows; r++) {
      const z = def.origin[1] + r * cell;
      if (z < f.min[1] || z > f.max[1]) continue;
      for (let c = 0; c <= cols; c++) {
        const x = def.origin[0] + c * cell;
        if (x >= f.min[0] && x <= f.max[0]) heights[r * (cols + 1) + c] = f.y;
      }
    }
  }
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const h = heights[i]!;
    if (!Number.isFinite(h)) throw new Error(`terrain: height ${i} is not a number`);
    if (h < min) min = h;
    if (h > max) max = h;
  }
  const out: BakedTerrain = { origin: [def.origin[0], def.origin[1]], cell, cols, rows, heights, min, max };
  baked.set(def, out);
  return out;
}

/** Whether world xz lies over the terrain grid (edges included). */
export function terrainContains(t: BakedTerrain, x: number, z: number): boolean {
  const fx = (x - t.origin[0]) / t.cell;
  const fz = (z - t.origin[1]) / t.cell;
  return fx >= 0 && fz >= 0 && fx <= t.cols && fz <= t.rows;
}

/**
 * The triangle under world xz: its cell, the local coordinates in it and its four corner
 * heights. Points off the grid are clamped onto its edge.
 */
function cellAt(t: BakedTerrain, x: number, z: number): { u: number; v: number; h00: number; h10: number; h01: number; h11: number } {
  const fx = Math.min(t.cols, Math.max(0, (x - t.origin[0]) / t.cell));
  const fz = Math.min(t.rows, Math.max(0, (z - t.origin[1]) / t.cell));
  const c = Math.min(t.cols - 1, Math.floor(fx));
  const r = Math.min(t.rows - 1, Math.floor(fz));
  const stride = t.cols + 1;
  const i = r * stride + c;
  const h = t.heights;
  return { u: fx - c, v: fz - r, h00: h[i]!, h10: h[i + 1]!, h01: h[i + stride]!, h11: h[i + stride + 1]! };
}

/** Terrain height at world xz (clamped onto the grid's edge outside it). */
export function terrainHeightAt(t: BakedTerrain, x: number, z: number): number {
  const { u, v, h00, h10, h01, h11 } = cellAt(t, x, z);
  if (u + v <= 1) return h00 + (h10 - h00) * u + (h01 - h00) * v;
  return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

/** [dh/dx, dh/dz] of the triangle under world xz. */
export function terrainGradientAt(t: BakedTerrain, x: number, z: number): [number, number] {
  const { u, v, h00, h10, h01, h11 } = cellAt(t, x, z);
  if (u + v <= 1) return [(h10 - h00) / t.cell, (h01 - h00) / t.cell];
  return [(h11 - h01) / t.cell, (h11 - h10) / t.cell];
}

/** Where a ball rests on the terrain (terrainSupport). */
export interface TerrainSupport {
  /** Height of the ball's lowest point when it rests on the ground: its centre is at y + radius. */
  y: number;
  /** Unit normal of the ground where the ball touches it (from the touching point to the centre). */
  n: Vec3;
}

/**
 * Where a ball of `radius` whose centre is over world xz rests on the terrain: the lowest it can
 * sit without dipping into any triangle within `radius` of the point, and the ground's normal
 * where it then touches (issue #156: robots stand on terrain in the sim's own code, not through
 * the character controller). On flat ground y is the ground height; on a plane of slope θ it is
 * the height under the centre + radius × (1 / cos θ − 1), as for the controller's capsule; near a
 * cliff it rises before the centre reaches the cliff's foot. Null when no triangle lies within
 * `radius` (off the grid).
 *
 * Exact on the sampler's triangles: the highest point of h(p) + √(radius² − |p − c|²) over each
 * triangle near the point. Uses only + − × ÷, √, min and max (the determinism rule above).
 */
export function terrainSupport(t: BakedTerrain, x: number, z: number, radius: number): TerrainSupport | null {
  const { cell, cols, rows, heights: h } = t;
  const stride = cols + 1;
  const ox = t.origin[0];
  const oz = t.origin[1];
  const c0 = Math.max(0, Math.floor((x - radius - ox) / cell));
  const c1 = Math.min(cols - 1, Math.floor((x + radius - ox) / cell));
  const r0 = Math.max(0, Math.floor((z - radius - oz) / cell));
  const r1 = Math.min(rows - 1, Math.floor((z + radius - oz) / cell));
  const r2 = radius * radius;
  // best: the highest centre found so far and where it touches
  let best = -Infinity;
  let px = 0;
  let py = 0;
  let pz = 0;
  /**
   * The plane of a triangle of cell (cx, cz): height h0 at (x0, z0), gradient (gx, gz); `lower` for
   * the triangle below the cell's diagonal (u + v ≤ 1 in the cell's local coordinates).
   */
  const plane = (x0: number, z0: number, h0: number, gx: number, gz: number, lower: boolean, cx: number, cz: number): void => {
    const secant = Math.sqrt(1 + gx * gx + gz * gz);
    // the touching point: radius × sin θ up the slope from the centre
    const tx = x + (radius * gx) / secant;
    const tz = z + (radius * gz) / secant;
    const u = (tx - cx) / cell;
    const v = (tz - cz) / cell;
    if (u < 0 || v < 0 || u > 1 || v > 1 || (lower ? u + v > 1 : u + v < 1)) return;
    const th = h0 + gx * (tx - x0) + gz * (tz - z0);
    const centre = th + Math.sqrt(Math.max(0, r2 - (tx - x) * (tx - x) - (tz - z) * (tz - z)));
    if (centre > best) {
      best = centre;
      px = tx;
      py = th;
      pz = tz;
    }
  };
  /**
   * An edge from (ax, az, ha) to (bx, bz, hb). Along its line, s metres from the point nearest
   * the centre (at distance d), the ball's centre would sit at hn + k·s + √(ρ² − s²) with
   * ρ² = radius² − d² and k the edge's rise per metre: highest at s = kρ / √(1 + k²), clamped to
   * the edge.
   */
  const edge = (ax: number, az: number, ha: number, bx: number, bz: number, hb: number): void => {
    const ex = bx - ax;
    const ez = bz - az;
    const len2 = ex * ex + ez * ez;
    const wx = ax - x;
    const wz = az - z;
    const t0 = -(wx * ex + wz * ez) / len2;
    const nx = wx + t0 * ex;
    const nz = wz + t0 * ez;
    const rho2 = r2 - nx * nx - nz * nz;
    if (rho2 <= 0) return;
    const len = Math.sqrt(len2);
    const rho = Math.sqrt(rho2);
    const lo = Math.max(-rho, -t0 * len);
    const hi = Math.min(rho, (1 - t0) * len);
    if (lo > hi) return;
    const k = (hb - ha) / len;
    const s = Math.min(hi, Math.max(lo, (k * rho) / Math.sqrt(1 + k * k)));
    const th = ha + (t0 + s / len) * (hb - ha);
    const centre = th + Math.sqrt(Math.max(0, rho2 - s * s));
    if (centre > best) {
      best = centre;
      px = ax + (t0 + s / len) * ex;
      py = th;
      pz = az + (t0 + s / len) * ez;
    }
  };
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const i = r * stride + c;
      const h00 = h[i]!;
      const h10 = h[i + 1]!;
      const h01 = h[i + stride]!;
      const h11 = h[i + stride + 1]!;
      const cx = ox + c * cell;
      const cz = oz + r * cell;
      plane(cx, cz, h00, (h10 - h00) / cell, (h01 - h00) / cell, true, cx, cz);
      plane(cx + cell, cz + cell, h11, (h11 - h01) / cell, (h11 - h10) / cell, false, cx, cz);
      // each edge once: this cell's −z, −x and diagonal edges, and the +z / +x edges of the last row / column
      edge(cx, cz, h00, cx + cell, cz, h10);
      edge(cx, cz, h00, cx, cz + cell, h01);
      edge(cx + cell, cz, h10, cx, cz + cell, h01);
      if (r === r1) edge(cx, cz + cell, h01, cx + cell, cz + cell, h11);
      if (c === c1) edge(cx + cell, cz, h10, cx + cell, cz + cell, h11);
    }
  }
  if (best === -Infinity) return null;
  return { y: best - radius, n: [(x - px) / radius, (best - py) / radius, (z - pz) / radius] };
}

/** World positions of the vertices as x, y, z: vertex (c, r) at index r * (cols + 1) + c. */
export function terrainVertices(t: BakedTerrain): Float32Array {
  const stride = t.cols + 1;
  const v = new Float32Array(stride * (t.rows + 1) * 3);
  for (let r = 0; r <= t.rows; r++) {
    for (let c = 0; c <= t.cols; c++) {
      const i = (r * stride + c) * 3;
      v[i] = t.origin[0] + c * t.cell;
      v[i + 1] = t.heights[r * stride + c]!;
      v[i + 2] = t.origin[1] + r * t.cell;
    }
  }
  return v;
}

/**
 * The triangles the sampler interpolates on, as indices into terrainVertices, three per triangle
 * and two per cell: (c, r), (c, r + 1), (c + 1, r) and (c + 1, r), (c, r + 1), (c + 1, r + 1).
 * That splits each cell from its (+x, −z) corner to its (−x, +z) corner and winds every triangle
 * counter-clockwise seen from above (facing up). The collider and the debug draw are built from
 * exactly these.
 */
export function terrainTriangles(t: BakedTerrain): Uint32Array {
  const stride = t.cols + 1;
  const idx = new Uint32Array(t.cols * t.rows * 6);
  let n = 0;
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      const i00 = r * stride + c;
      idx[n++] = i00;
      idx[n++] = i00 + stride;
      idx[n++] = i00 + 1;
      idx[n++] = i00 + 1;
      idx[n++] = i00 + stride;
      idx[n++] = i00 + stride + 1;
    }
  }
  return idx;
}

/**
 * The height the sim's kill planes hang from: 0, or the lowest terrain vertex when lower. Robots
 * below it − 20 m are out of the world, projectiles below it − 10 m expire (unchanged on maps
 * without terrain or with none below 0).
 */
export function lowestGround(map: Pick<MapDef, 'terrain'>): number {
  return map.terrain ? Math.min(0, bakeTerrain(map.terrain).min) : 0;
}

/**
 * Fraction of top speed (measured across the ground) a robot keeps driving up `grade` (rise per
 * metre across; ≤ 0 is level or downhill): cos² of the slope.
 *
 * Slope speed policy (issue #89): the character controller's own. Rapier's controller lays a
 * level move onto the slope it climbs, so a robot keeps cos² of the slope of its top speed going
 * up, measured across the ground (88% at 20°, 67% at 35°, where it stops climbing), and its full
 * speed going down: no extra rule in the sim, and built ramps behave the same. A* (route costs)
 * and measure.ts (drive times) price it on terrain; on built ramps they keep their old prices so
 * the maps without terrain route and measure exactly as before.
 */
export function slopeSpeedFactor(grade: number): number {
  if (!(grade > 0)) return 1;
  return 1 / (1 + grade * grade);
}

/**
 * FNV-1a (32-bit) of the grid and every baked height, as little-endian bytes: 8 hex digits. Equal
 * on every side that baked the same terrain (page, server, worker threads).
 */
export function terrainHash(t: BakedTerrain): string {
  const buf = new DataView(new ArrayBuffer(8));
  let h = 0x811c9dc5;
  const bytes = (n: number): void => {
    for (let i = 0; i < n; i++) h = Math.imul(h ^ buf.getUint8(i), 0x01000193);
  };
  for (const v of [t.cols, t.rows, t.cell, t.origin[0], t.origin[1]]) {
    buf.setFloat64(0, v, true);
    bytes(8);
  }
  for (let i = 0; i < t.heights.length; i++) {
    buf.setFloat32(0, t.heights[i]!, true);
    bytes(4);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** How close (m) a ground point must be to a primitive's top to count as standing on it (snapToTerrain). */
export const SNAP_ON_PRIMITIVE = 0.5;

/** Height of a solid primitive's top surface at world xz (a ramp's slope), or null off its footprint. */
function primitiveTopAt(p: MapPrimitive, x: number, z: number): number | null {
  if (p.solid === false) return null;
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = x - p.pos[0];
  const dz = z - p.pos[2];
  // inverse of the yaw rotation (primFootprint in types.ts)
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const [sx, sy, sz] = p.size;
  if (p.kind === 'cylinder' ? dx * dx + dz * dz > (sx * sx) / 4 : Math.abs(lx) > sx / 2 || Math.abs(lz) > sz / 2) return null;
  const bottom = p.pos[1] - sy / 2;
  return p.kind === 'ramp' ? bottom + sy * (lz / sz + 0.5) : bottom + sy;
}

/**
 * The map with every ground point on the terrain moved onto its baked height: spawns, bases,
 * battery stands, bomb spawns and targets, pick-ups, jump pads (pad and landing), lifts (the low
 * stop), props, perches, the hold point and the fairness points. A point over the grid stays
 * where it is only when it stands on a built piece: a solid primitive whose top there is within
 * SNAP_ON_PRIMITIVE of the point's height and above the ground (a deck, a ramp). Every other
 * point goes onto the ground, up or down. Authors write ground points on terrain at y = 0 and
 * wrap the map in this. A map without terrain is returned as is.
 */
export function snapToTerrain(map: MapDef): MapDef {
  if (!map.terrain) return map;
  const t = bakeTerrain(map.terrain);
  const snap = (p: Vec3): Vec3 => {
    if (!terrainContains(t, p[0], p[2])) return p;
    const h = terrainHeightAt(t, p[0], p[2]);
    const built = map.primitives.some((q) => {
      const top = primitiveTopAt(q, p[0], p[2]);
      return top !== null && top > h + 0.05 && Math.abs(top - p[1]) <= SNAP_ON_PRIMITIVE;
    });
    return built ? p : [p[0], h, p[2]];
  };
  const teams = <T>(r: Record<Team, T>, f: (v: T) => T): Record<Team, T> => ({ red: f(r.red), blue: f(r.blue) });
  return {
    ...map,
    spawns: teams(map.spawns, (list) => list.map(snap)),
    bases: teams(map.bases, snap),
    batteries: teams(map.batteries, snap),
    bombSpawns: teams(map.bombSpawns, snap),
    bombTargets: teams(map.bombTargets, snap),
    pickups: map.pickups.map(snap),
    jumpPads: map.jumpPads?.map((p) => ({ ...p, pos: snap(p.pos), target: snap(p.target) })),
    elevators: map.elevators?.map((e) => ({ ...e, pos: snap(e.pos) })),
    props: map.props?.map((p) => ({ ...p, pos: snap(p.pos) })),
    perches: map.perches?.map(snap),
    holdPoint: map.holdPoint && { ...map.holdPoint, pos: snap(map.holdPoint.pos) },
    fairness: map.fairness && {
      contested: map.fairness.contested.map((c) => ({ ...c, pos: snap(c.pos) })),
      entrances: teams(map.fairness.entrances, (list) => list.map((e) => ({ ...e, pos: snap(e.pos) }))),
    },
  };
}
