// Reads a MapDef and classifies its primitives (floor, perimeter walls, inner walls,
// platforms, blocks, ramps, liquids) so dressing is generated relative to the layout's
// features instead of hard-coded coordinates. Robust to any layout M produces.

import { containsXZ, footprintArea, hasFlatTop, hasOutline, heightRangeAt, minWidthOf, sideFaces } from '../../../shared/maps/solids';
import { bakeTerrain, terrainContains, terrainHeightAt, type BakedTerrain } from '../../../shared/maps/terrain';
import type { MapDef, MapPrimitive } from '../../../shared/maps/types';
import type { Vec3 } from '../../../shared/types';
import { liquidFor, resolveTheme, type LiquidKind, type ThemeId, type ThemeLook } from './themes';
import { largeThemeFor } from './dressing/large/registry';
import type { LargeThemeSpec } from './dressing/large/spec';

export interface Piece {
  prim: MapPrimitive;
  cx: number;
  cz: number;
  /** Half extents in the piece's local frame (before yaw). */
  hx: number;
  hz: number;
  yaw: number;
  bottom: number;
  top: number;
}

export interface Edge {
  /** Start and end points of the edge at height y. */
  a: [number, number];
  b: [number, number];
  y: number;
  /** Outward normal (xz). */
  n: [number, number];
  piece: Piece;
}

export interface MapAnalysis {
  map: MapDef;
  theme: ThemeLook;
  /** The large-map theme spec dressing this map (dressing/large), if its theme string names one. */
  large?: LargeThemeSpec;
  /** Height of the main floor surface. */
  floorY: number;
  /** The map's terrain, baked (issue #89; drawn by terrain/TerrainView.ts, read by groundAt). */
  terrain?: BakedTerrain;
  floors: Piece[];
  perimeterWalls: Piece[];
  innerWalls: Piece[];
  platforms: Piece[];
  blocks: Piece[];
  ramps: Piece[];
  cylinders: Piece[];
  liquids: { piece: Piece; kind: LiquidKind }[];
  /** All solid pieces (for free-space tests). */
  solids: Piece[];
  /** Inner faces of perimeter walls (facing into the arena). */
  wallFaces: Edge[];
  /** Top edges of raised platforms, excluding sections where a ramp meets them. */
  platformEdges: Edge[];
  /** Important points to keep clear of clutter (spawns, pick-ups, objectives, pads). */
  keepClear: { x: number; z: number; r: number }[];
  center: [number, number];
  halfDiag: number;
}

export function pieceOf(p: MapPrimitive): Piece {
  const r = p.kind === 'cylinder' ? p.size[0] / 2 : 0;
  return {
    prim: p,
    cx: p.pos[0],
    cz: p.pos[2],
    hx: r || p.size[0] / 2,
    hz: r || p.size[2] / 2,
    yaw: ((p.rotY ?? 0) * Math.PI) / 180,
    bottom: p.pos[1] - p.size[1] / 2,
    top: p.pos[1] + p.size[1] / 2,
  };
}

/** Local → world for a piece (yaw convention: rotY 90 makes local +Z face +X). */
export function toWorld(pc: Piece, lx: number, lz: number): [number, number] {
  const c = Math.cos(pc.yaw);
  const s = Math.sin(pc.yaw);
  return [pc.cx + lx * c + lz * s, pc.cz - lx * s + lz * c];
}

export function toLocal(pc: Piece, x: number, z: number): [number, number] {
  const dx = x - pc.cx;
  const dz = z - pc.cz;
  const c = Math.cos(pc.yaw);
  const s = Math.sin(pc.yaw);
  return [dx * c - dz * s, dx * s + dz * c];
}

export function insidePiece(pc: Piece, x: number, z: number, margin = 0): boolean {
  if (hasOutline(pc.prim)) return containsXZ(pc.prim, x, z, margin);
  const [lx, lz] = toLocal(pc, x, z);
  if (pc.prim.kind === 'cylinder') return Math.hypot(lx, lz) <= pc.hx + margin;
  return Math.abs(lx) <= pc.hx + margin && Math.abs(lz) <= pc.hz + margin;
}

/** The top edges of a piece (a box's four, a prism's or convex piece's outline), with outward normals. */
export function edgesOf(pc: Piece, y = pc.top): Edge[] {
  if (hasOutline(pc.prim)) return sideFaces(pc.prim).map((f) => ({ a: f.a, b: f.b, y, n: f.n, piece: pc }));
  const corners: [number, number][] = [
    toWorld(pc, -pc.hx, -pc.hz),
    toWorld(pc, pc.hx, -pc.hz),
    toWorld(pc, pc.hx, pc.hz),
    toWorld(pc, -pc.hx, pc.hz),
  ];
  const out: Edge[] = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    // corners go counter-clockwise seen from above in local space; outward = (dz, -dx)
    let n: [number, number] = [dz / len, -dx / len];
    const mx = (a[0] + b[0]) / 2 - pc.cx;
    const mz = (a[1] + b[1]) / 2 - pc.cz;
    if (n[0] * mx + n[1] * mz < 0) n = [-n[0], -n[1]];
    out.push({ a, b, y, n, piece: pc });
  }
  return out;
}

export function analyzeMap(map: MapDef): MapAnalysis {
  const large = largeThemeFor(map);
  const theme: ThemeLook = large ? { ...large.look, id: large.id as ThemeId, ...(large.objects ? { objects: large.objects } : {}) } : resolveTheme(map);
  const b = map.bounds;
  const W = b.maxX - b.minX;
  const D = b.maxZ - b.minZ;
  const a: MapAnalysis = {
    map,
    theme,
    ...(large ? { large } : {}),
    ...(map.terrain ? { terrain: bakeTerrain(map.terrain) } : {}),
    floorY: 0,
    floors: [],
    perimeterWalls: [],
    innerWalls: [],
    platforms: [],
    blocks: [],
    ramps: [],
    cylinders: [],
    liquids: [],
    solids: [],
    wallFaces: [],
    platformEdges: [],
    keepClear: [],
    center: [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2],
    halfDiag: Math.hypot(W, D) / 2,
  };
  let floorArea = 0;
  for (const p of map.primitives) {
    const pc = pieceOf(p);
    // (a zone draped over terrain is drawn as a decal on the ground, never as a flat liquid)
    const liquid = p.drape && map.terrain ? null : liquidFor(p, theme);
    if (liquid) {
      a.liquids.push({ piece: pc, kind: liquid });
      continue;
    }
    const solid = p.solid !== false;
    const shaped = hasOutline(p);
    const area = shaped ? footprintArea(p) : pc.hx * pc.hz * 4;
    if (solid) a.solids.push(pc);
    if (p.kind === 'ramp') {
      a.ramps.push(pc);
      continue;
    }
    if (p.kind === 'cylinder') {
      a.cylinders.push(pc);
      continue;
    }
    // a convex piece's top may slope: never a platform with flat top edges
    if (p.kind === 'convex') {
      if (solid) a.blocks.push(pc);
      continue;
    }
    if (area > W * D * 0.3 && p.size[1] < 3) {
      a.floors.push(pc);
      if (area > floorArea) {
        floorArea = area;
        a.floorY = pc.top;
      }
      continue;
    }
    if (!solid) continue;
    const h = pc.top - pc.bottom;
    const thin = (shaped ? minWidthOf(p) : Math.min(pc.hx, pc.hz) * 2) <= 2.2;
    const long = Math.max(pc.hx, pc.hz) * 2 >= 3;
    const nearEdge =
      Math.abs(pc.cx - pc.hx - b.minX) < 2.5 && pc.hx < 2 ||
      Math.abs(pc.cx + pc.hx - b.maxX) < 2.5 && pc.hx < 2 ||
      Math.abs(pc.cz - pc.hz - b.minZ) < 2.5 && pc.hz < 2 ||
      Math.abs(pc.cz + pc.hz - b.maxZ) < 2.5 && pc.hz < 2 ||
      pc.cx <= b.minX + 0.6 || pc.cx >= b.maxX - 0.6 || pc.cz <= b.minZ + 0.6 || pc.cz >= b.maxZ - 0.6;
    if (thin && long && h >= 1.5 && nearEdge && !p.navIgnore) a.perimeterWalls.push(pc);
    else if (p.navIgnore) a.blocks.push(pc);
    else if (thin && long && h >= 1.5) a.innerWalls.push(pc);
    else if (pc.top >= 0.8 && pc.hx >= 1.5 && pc.hz >= 1.5 && h < 6 && area >= 9 && !/crate|barrel|box/.test(p.material)) a.platforms.push(pc);
    else a.blocks.push(pc);
  }
  // Inner faces of perimeter walls: the long face whose normal points to the arena centre.
  for (const w of a.perimeterWalls) {
    for (const e of edgesOf(w, w.bottom)) {
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      if (len < 2) continue;
      const mx = (e.a[0] + e.b[0]) / 2;
      const mz = (e.a[1] + e.b[1]) / 2;
      const toC: [number, number] = [a.center[0] - mx, a.center[1] - mz];
      if (e.n[0] * toC[0] + e.n[1] * toC[1] > 0) a.wallFaces.push(e);
    }
  }
  // Platform top edges, minus where ramps meet them (sampled in 1 m steps).
  for (const pl of a.platforms) {
    for (const e of edgesOf(pl)) {
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      const steps = Math.max(1, Math.round(len));
      let runStart = -1;
      const flush = (endI: number): void => {
        if (runStart < 0) return;
        const t0 = runStart / steps;
        const t1 = endI / steps;
        if ((t1 - t0) * len >= 0.8)
          a.platformEdges.push({
            a: [e.a[0] + (e.b[0] - e.a[0]) * t0, e.a[1] + (e.b[1] - e.a[1]) * t0],
            b: [e.a[0] + (e.b[0] - e.a[0]) * t1, e.a[1] + (e.b[1] - e.a[1]) * t1],
            y: e.y,
            n: e.n,
            piece: pl,
          });
        runStart = -1;
      };
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const x = e.a[0] + (e.b[0] - e.a[0]) * t + e.n[0] * 0.6;
        const z = e.a[1] + (e.b[1] - e.a[1]) * t + e.n[1] * 0.6;
        const covered = a.solids.some((s) => s !== pl && s.top >= e.y - 0.3 && insidePiece(s, x, z, 0.05));
        if (covered) flush(i);
        else if (runStart < 0) runStart = i;
      }
      flush(steps);
    }
  }
  const keep = (p: Vec3, r: number): void => {
    a.keepClear.push({ x: p[0], z: p[2], r });
  };
  for (const t of ['red', 'blue'] as const) {
    for (const s of map.spawns[t]) keep(s, 2);
    keep(map.batteries[t], 2.5);
    keep(map.bombSpawns[t], 2);
    keep(map.bombTargets[t], 3);
  }
  for (const p of map.pickups) keep(p, 2);
  for (const j of map.jumpPads ?? []) keep(j.pos, (j.radius ?? 1.6) + 1);
  for (const e of map.elevators ?? []) keep(e.pos, Math.max(e.size[0], e.size[2]) * 0.7 + 1);
  for (const p of map.props ?? []) keep(p.pos, Math.max(p.size[0], p.size[2]) * 0.7 + 0.5);
  return a;
}

/** True if a solid's top at floorY lies under (x,z) (false over a sunken area, e.g. The Gulch's riverbed). */
export function hasMainFloorAt(a: MapAnalysis, x: number, z: number): boolean {
  for (const s of a.solids) if (Math.abs(s.top - a.floorY) < 0.1 && hasFlatTop(s.prim) && insidePiece(s, x, z)) return true;
  return false;
}

/** True if (x,z) is open floor: not inside a solid or liquid, and clear of key points. */
export function isOpenFloor(a: MapAnalysis, x: number, z: number, r: number): boolean {
  const b = a.map.bounds;
  if (x < b.minX + r || x > b.maxX - r || z < b.minZ + r || z > b.maxZ - r) return false;
  if (!hasMainFloorAt(a, x, z)) return false;
  for (const s of a.solids) if (s.top > a.floorY + 0.05 && insidePiece(s, x, z, r)) return false;
  for (const l of a.liquids) if (insidePiece(l.piece, x, z, r)) return false;
  for (const k of a.keepClear) if (Math.hypot(k.x - x, k.z - z) < k.r + r) return false;
  return true;
}

/**
 * Ground height at (x,z): the terrain where the map has one (issue #90), else the main floor, raised
 * to the top of any solid standing there up to 8 m over it (navIgnore roofs and ramps left out;
 * a convex piece's top where (x, z) is on it).
 */
export function groundAt(a: MapAnalysis, x: number, z: number): number {
  const t = a.terrain;
  const base = t && terrainContains(t, x, z) ? terrainHeightAt(t, x, z) : a.floorY;
  let y = base;
  for (const s of a.solids) {
    if (s.prim.navIgnore || s.prim.kind === 'ramp') continue;
    const top = s.prim.kind === 'convex' ? (heightRangeAt(s.prim, x, z)?.[1] ?? -Infinity) : s.top;
    if (top > y && top < base + 8 && insidePiece(s, x, z)) y = top;
  }
  return y;
}
