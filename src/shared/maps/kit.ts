// Small helpers for writing MapDefs by hand: ground-standing boxes, directional ramps,
// decals, and team-aware mirroring across x = 0 (red half on -X, blue half on +X).

import type { Vec3 } from '../types';
import { clipToRect, footprintOf, hull2, mirrorShapeX, signedArea, type RectXZ } from './solids';
import type { ElevatorDef, JumpPadDef, MapPrimitive, PropDef } from './types';

type Extra = Partial<Omit<MapPrimitive, 'kind' | 'pos' | 'size' | 'material' | 'outline' | 'hull'>>;

/** Box standing on `base` (bottom face at y = base) centred at x/z. */
export function block(x: number, z: number, sx: number, sz: number, h: number, material: string, base = 0, extra: Extra = {}): MapPrimitive {
  return { kind: 'box', pos: [x, base + h / 2, z], size: [sx, h, sz], material, ...extra };
}

/** Box spanning x0..x1, z0..z1 with height h from `base`. */
export function span(x0: number, x1: number, z0: number, z1: number, h: number, material: string, base = 0, extra: Extra = {}): MapPrimitive {
  return block((x0 + x1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(z1 - z0), h, material, base, extra);
}

export type RampDir = '+x' | '-x' | '+z' | '-z';
const RAMP_ROT: Record<RampDir, number> = { '+z': 0, '+x': 90, '-z': 180, '-x': -90 };

/**
 * Ramp rising toward `dir`, centred at x/z, `width` across, `length` along the rise,
 * bottom at `base`, top at base + h.
 */
export function ramp(x: number, z: number, width: number, length: number, h: number, dir: RampDir, material = 'ramp', base = 0, extra: Extra = {}): MapPrimitive {
  return { kind: 'ramp', pos: [x, base + h / 2, z], size: [width, h, length], rotY: RAMP_ROT[dir], material, ...extra };
}

/** Pillar cylinder standing on `base`. */
export function pillar(x: number, z: number, d: number, h: number, material = 'pillar', base = 0): MapPrimitive {
  return { kind: 'cylinder', pos: [x, base + h / 2, z], size: [d, h, d], material };
}

/**
 * Prism (issue #93): the convex outline `points` (world x/z, either winding) extruded from `base`
 * to base + h. A wedged mass, a chamfered corner, a cut that fills a corner of the map, a facet of
 * a curved wall. The piece is centred on the outline's bounding box (no rotY).
 */
export function prism(points: readonly [number, number][], h: number, material: string, base = 0, extra: Extra = {}): MapPrimitive {
  const xs = points.map((q) => q[0]);
  const zs = points.map((q) => q[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  let outline = points.map(([x, z]) => [x - cx, z - cz] as [number, number]);
  if (signedArea(outline) > 0) outline = outline.reverse();
  return { kind: 'prism', pos: [cx, base + h / 2, cz], size: [x1 - x0, h, z1 - z0], outline, material, ...extra };
}

/**
 * A box piece with its four upright corners cut off by `cut` metres: the same pos, size and
 * rotY, an eight-sided prism inside the box (a rock or a heap that should not read as a crate).
 */
export function chamfered(box: MapPrimitive, cut: number): MapPrimitive {
  const [hx, hz] = [box.size[0] / 2, box.size[2] / 2];
  // a straight piece of every side stays (the outline must stay strictly convex)
  const c = Math.min(cut, box.size[0] * 0.45, box.size[2] * 0.45);
  const outline: [number, number][] = [
    [-hx, -hz + c],
    [-hx, hz - c],
    [-hx + c, hz],
    [hx - c, hz],
    [hx, hz - c],
    [hx, -hz + c],
    [hx - c, -hz],
    [-hx + c, -hz],
  ];
  return { ...box, kind: 'prism', outline };
}

/**
 * A piece's footprint cut by a rectangle, as a prism of the same height (issue #93): an
 * out-of-bounds mass that was a turned box standing out past the arena wall becomes the shape it
 * is inside the wall's outer face (`rect`), the same everywhere a robot can be.
 */
export function cutPrism(p: MapPrimitive, rect: RectXZ): MapPrimitive {
  const { kind: _k, pos, size, rotY: _r, outline: _o, hull: _h, material, ...rest } = p;
  // (hull2 drops the repeated and straight corners a cut can leave)
  return prism(hull2(clipToRect(footprintOf(p), rect)), size[1], material, pos[1] - size[1] / 2, rest);
}

/** Convex piece (issue #93): the convex hull of world `points`, centred on their bounding box. */
export function convexPiece(points: readonly Vec3[], material: string, extra: Extra = {}): MapPrimitive {
  const lo = [0, 1, 2].map((k) => Math.min(...points.map((q) => q[k]!)));
  const hi = [0, 1, 2].map((k) => Math.max(...points.map((q) => q[k]!)));
  const c = [0, 1, 2].map((k) => (lo[k]! + hi[k]!) / 2) as Vec3;
  return {
    kind: 'convex',
    pos: c,
    size: [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!],
    hull: points.map((q) => [q[0] - c[0], q[1] - c[1], q[2] - c[2]] as Vec3),
    material,
    ...extra,
  };
}

/** Flush non-solid floor decal / zone (water, slush, base pad, stripes). */
export function decal(x0: number, x1: number, z0: number, z1: number, material: string, base = 0, extra: Extra = {}): MapPrimitive {
  return { kind: 'box', pos: [(x0 + x1) / 2, base + 0.02, (z0 + z1) / 2], size: [Math.abs(x1 - x0), 0.04, Math.abs(z1 - z0)], material, solid: false, ...extra };
}

/** Team-coloured tags end in `Red` / `Blue` (baseRed, wallRed …); the mirror swaps them. */
export const swapTeam = (m: string): string => (m.endsWith('Red') ? `${m.slice(0, -3)}Blue` : m.endsWith('Blue') ? `${m.slice(0, -4)}Red` : m);
export const mx = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];

/** prims + their mirror across x = 0 (team decals swapped). */
export function mirrored(prims: readonly MapPrimitive[]): MapPrimitive[] {
  return [
    ...prims,
    ...prims.map((p) => ({
      ...p,
      pos: mx(p.pos),
      rotY: p.rotY !== undefined ? -p.rotY : undefined,
      ...mirrorShapeX(p),
      material: swapTeam(p.material),
    })),
  ];
}

export function mirroredPoints(pts: readonly Vec3[]): Vec3[] {
  return [...pts, ...pts.map(mx)];
}

export function mirroredPads(pads: readonly JumpPadDef[]): JumpPadDef[] {
  return [...pads, ...pads.map((p) => ({ ...p, pos: mx(p.pos), target: mx(p.target) }))];
}

export function mirroredElevators(els: readonly ElevatorDef[]): ElevatorDef[] {
  return [...els, ...els.map((e) => ({ ...e, pos: mx(e.pos), rotY: e.rotY !== undefined ? -e.rotY : undefined }))];
}

export function mirroredProps(props: readonly PropDef[]): PropDef[] {
  return [...props, ...props.map((p) => ({ ...p, pos: mx(p.pos), rotY: p.rotY !== undefined ? -p.rotY : undefined }))];
}

// Common prop presets (ground point + kind). Sizes are full extents.
export const crate = (x: number, z: number, base = 0, rotY?: number): PropDef => ({ kind: 'crate', pos: [x, base, z], size: [1.6, 1.6, 1.6], hp: 60, rotY });
export const bigCrate = (x: number, z: number, base = 0, rotY?: number): PropDef => ({ kind: 'stack', pos: [x, base, z], size: [2.2, 2.6, 2.2], hp: 130, rotY });
export const barrel = (x: number, z: number, base = 0): PropDef => ({ kind: 'barrel', pos: [x, base, z], size: [1.1, 1.4, 1.1], hp: 40, explode: { damage: 45, radius: 3.5 } });

/**
 * Camera bay behind a spawn yard (§5 "Stage 7 — match-start view"). The battle camera sits
 * 12 m behind P0 on the fixed aim line (§2.4), so an end wall 5–7 m behind the spawns would
 * shorten the boom at every match start. The bay opens the end wall between z = ±half and sets
 * it back `depth` m; a raised dock `dockH` m high fills the bay floor, so robots cannot enter
 * (autostep 0.45 m, no jump) and nav still ends at the old wall line (the bounds edge). The
 * camera rides above the dock; nothing in the arena changes.
 */
export interface SpawnBay {
  /** Half width of the opening along z (centred on z = 0). */
  half: number;
  /** How far the end wall moves back (m). */
  depth: number;
  /** Dock top above y = 0 (m): ≥ 1 m over the floor in front (autostep 0.45 m), below the camera → robot sight lines. */
  dockH: number;
  /** Dock material (must have a palette colour). */
  dock: string;
}

/**
 * The west end wall (inner face x = -W/2, z -zEnd..zEnd, height h from `base`) opened by a
 * camera bay. `sx` = 1 returns the east one (mirrored x).
 */
export function endWallWithBay(sx: -1 | 1, W: number, zEnd: number, h: number, wall: string, bay: SpawnBay, base = 0): MapPrimitive[] {
  const x0 = -W / 2;
  const xb = x0 - bay.depth;
  const z = bay.half;
  const west: MapPrimitive[] = [
    span(x0 - 1, x0, z, zEnd, h, wall, base),
    span(x0 - 1, x0, -zEnd, -z, h, wall, base),
    span(xb - 1, xb, -z - 1, z + 1, h, wall, base),
    span(xb, x0 - 1, z, z + 1, h, wall, base),
    span(xb, x0 - 1, -z - 1, -z, h, wall, base),
    span(xb, x0, -z, z, bay.dockH, bay.dock, base),
  ];
  return sx < 0 ? west : west.map((p) => ({ ...p, pos: mx(p.pos) }));
}

/**
 * Perimeter walls (height h) around a W x D floor centred on the origin, plus the floor slab.
 * With `bay`, both end walls (or only the west one) open into a camera bay (endWallWithBay).
 */
export function arenaShell(W: number, D: number, h: number, floor = 'floor', wall = 'wall', bay?: SpawnBay, bayEnds: 'both' | 'west' = 'both'): MapPrimitive[] {
  return [{ kind: 'box', pos: [0, -0.5, 0], size: [W + 2, 1, D + 2], material: floor }, ...arenaWalls(W, D, h, wall, bay, bayEnds)];
}

/** arenaShell without the floor slab: pair it with sunkenGround for a map with pits. */
export function arenaWalls(W: number, D: number, h: number, wall = 'wall', bay?: SpawnBay, bayEnds: 'both' | 'west' = 'both'): MapPrimitive[] {
  const east: MapPrimitive[] = bay && bayEnds === 'both' ? endWallWithBay(1, W, D / 2 + 1, h, wall, bay) : [{ kind: 'box', pos: [W / 2 + 0.5, h / 2, 0], size: [1, h, D + 2], material: wall }];
  const west: MapPrimitive[] = bay ? endWallWithBay(-1, W, D / 2 + 1, h, wall, bay) : [{ kind: 'box', pos: [-W / 2 - 0.5, h / 2, 0], size: [1, h, D + 2], material: wall }];
  return [
    { kind: 'box', pos: [0, h / 2, D / 2 + 0.5], size: [W + 2, h, 1], material: wall },
    { kind: 'box', pos: [0, h / 2, -D / 2 - 0.5], size: [W + 2, h, 1], material: wall },
    ...east,
    ...west,
  ];
}

/** [from, to] = full-height gap (door); with sill/lintel = window (wall below and above). */
export type Gap = [number, number] | { from: number; to: number; sill: number; lintel: number };
const gapRange = (g: Gap): [number, number] => (Array.isArray(g) ? g : [g.from, g.to]);

function wallRun(along: 'x' | 'z', at: number, a0: number, a1: number, h: number, mat: string, base: number, gaps: Gap[]): MapPrimitive[] {
  const out: MapPrimitive[] = [];
  const piece = (u0: number, u1: number, hh: number, b: number): void => {
    if (u1 - u0 <= 0.01 || hh <= 0.01) return;
    out.push(along === 'x' ? span(u0, u1, at, at + 1, hh, mat, b) : span(at, at + 1, u0, u1, hh, mat, b));
  };
  const sorted = [...gaps].sort((p, q) => gapRange(p)[0] - gapRange(q)[0]);
  let u = a0;
  for (const g of sorted) {
    const [g0, g1] = gapRange(g);
    piece(u, g0, h, base);
    if (!Array.isArray(g)) {
      piece(g0, g1, g.sill, base);
      piece(g0, g1, h - g.lintel, base + g.lintel);
    }
    u = g1;
  }
  piece(u, a1, h, base);
  return out;
}
/** 1 m wall occupying z..z+1 along x. */
export const wallX = (z: number, x0: number, x1: number, h: number, mat: string, base = 0, gaps: Gap[] = []) => wallRun('x', z, x0, x1, h, mat, base, gaps);
/** 1 m wall occupying x..x+1 along z. */
export const wallZ = (x: number, z0: number, z1: number, h: number, mat: string, base = 0, gaps: Gap[] = []) => wallRun('z', x, z0, z1, h, mat, base, gaps);

/** Slab x0..x1, z0..z1 (thickness t, bottom at `base`) with one rectangular hole. */
export function slab(x0: number, x1: number, z0: number, z1: number, t: number, mat: string, base: number, hole?: [number, number, number, number]): MapPrimitive[] {
  if (!hole) return [span(x0, x1, z0, z1, t, mat, base)];
  const [hx0, hx1, hz0, hz1] = hole;
  return [span(x0, hx0, z0, z1, t, mat, base), span(hx1, x1, z0, z1, t, mat, base), span(hx0, hx1, z0, hz0, t, mat, base), span(hx0, hx1, hz1, z1, t, mat, base)]
    .filter((p) => p.size[0] > 0.01 && p.size[2] > 0.01);
}

/** A rectangular sunken area for sunkenGround (x0..x1, z0..z1). */
export interface Pit {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Top of the pit floor (negative). */
  floor: number;
  /** Material of the pit floor (default the `pitFloor` argument). */
  material?: string;
}

/**
 * Ground for an arenaWalls shell with sunken pits: replaces arenaShell's floor slab over the
 * same footprint (x ±(W/2+1), z ±(D/2+1)). Outside the pits the top is at y = 0; inside a pit
 * it is at `pit.floor` (where pits overlap, the lower floor wins). Every piece shares one
 * bottom, 1 m below the lowest floor, so pit sides are solid faces and nothing falls through.
 * The footprint is cut on the pits' x / z edges, then equal neighbouring cells are merged
 * (into rows, then rows with the same x range) to keep the primitive count low. With no pits
 * this is exactly arenaShell's floor slab.
 */
export function sunkenGround(W: number, D: number, pits: readonly Pit[], floor = 'floor', pitFloor = 'pitFloor'): MapPrimitive[] {
  const X = W / 2 + 1;
  const Z = D / 2 + 1;
  const bottom = Math.min(0, ...pits.map((p) => p.floor)) - 1;
  const cuts = (outer: number, edges: number[]): number[] =>
    [...new Set([-outer, outer, ...edges.map((v) => Math.max(-outer, Math.min(outer, v)))])].sort((a, b) => a - b);
  const xs = cuts(X, pits.flatMap((p) => [p.x0, p.x1]));
  const zs = cuts(Z, pits.flatMap((p) => [p.z0, p.z1]));
  type Rect = { x0: number; x1: number; z0: number; z1: number; top: number; mat: string };
  const rects: Rect[] = [];
  let open = new Map<string, Rect>(); // rects that reach the current row's z0, by x range + kind
  for (let b = 0; b + 1 < zs.length; b++) {
    const z0 = zs[b]!;
    const z1 = zs[b + 1]!;
    const cz = (z0 + z1) / 2;
    // This row's runs of equal cells along x.
    const runs: Rect[] = [];
    for (let a = 0; a + 1 < xs.length; a++) {
      const cx = (xs[a]! + xs[a + 1]!) / 2;
      let top = 0;
      let mat = floor;
      for (const p of pits) {
        const inside = cx > Math.min(p.x0, p.x1) && cx < Math.max(p.x0, p.x1) && cz > Math.min(p.z0, p.z1) && cz < Math.max(p.z0, p.z1);
        if (inside && p.floor < top) {
          top = p.floor;
          mat = p.material ?? pitFloor;
        }
      }
      const last = runs[runs.length - 1];
      if (last && last.top === top && last.mat === mat) last.x1 = xs[a + 1]!;
      else runs.push({ x0: xs[a]!, x1: xs[a + 1]!, z0, z1, top, mat });
    }
    // Extend the previous row's rect when the run matches it exactly.
    const next = new Map<string, Rect>();
    for (const r of runs) {
      const key = `${r.x0}|${r.x1}|${r.top}|${r.mat}`;
      const prev = open.get(key);
      if (prev) prev.z1 = z1;
      else rects.push(r);
      next.set(key, prev ?? r);
    }
    open = next;
  }
  return rects.map((r) => ({
    kind: 'box',
    pos: [(r.x0 + r.x1) / 2 + 0, (r.top + bottom) / 2, (r.z0 + r.z1) / 2 + 0],
    size: [r.x1 - r.x0, r.top - bottom, r.z1 - r.z0],
    material: r.mat,
  }));
}
