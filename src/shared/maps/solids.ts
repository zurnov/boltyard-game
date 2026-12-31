// The shape of a map piece as every layer reads it (issue #93): the sim's colliders, the client's
// meshes, the look engine's rules, the plans and the terrain zones all ask here instead of
// treating a piece as its box. Pure (no three.js, no Rapier) so the server, the client and the
// tools share it.
//
// Conventions: a piece's local frame is centred on `pos` and turned by `rotY` (shared/math.ts:
// rotY 90 turns local +Z to +X). Polygons in x/z run counter-clockwise seen from above, which is
// a negative signed area in (x, z) (see signedArea).

import type { Vec3 } from '../types';
import type { MapPrimitive } from './types';

export type XZ = [number, number];
/** An axis-aligned rectangle in x/z (bounds, a cut). */
export interface RectXZ {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Whether a piece's footprint is its own outline (prism, convex) rather than its box or circle. */
export const hasOutline = (p: Pick<MapPrimitive, 'kind'>): boolean => p.kind === 'prism' || p.kind === 'convex';
/** Whether a piece's top is flat across its whole footprint, so its `top` is floor height everywhere on it (box, prism). */
export const hasFlatTop = (p: Pick<MapPrimitive, 'kind'>): boolean => p.kind === 'box' || p.kind === 'prism';

/** Outward unit normal of edge a → b of an outline that runs counter-clockwise seen from above. */
export function edgeNormal(a: XZ, b: XZ): XZ {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
}

/** Most points a prism outline may have (and fewest). */
export const OUTLINE_MIN = 3;
export const OUTLINE_MAX = 12;
/** Most points a convex piece may have (and fewest). */
export const HULL_MIN = 4;
export const HULL_MAX = 24;
/** Sides of the polygon a cylinder's footprint is drawn and tested as. */
const CYLINDER_SIDES = 32;
const EPS = 1e-6;
/** How far pos and size may be off the points' bounding box (map data is written to the cm). */
const FIT_TOL = 1e-3;

/** Twice the signed area of an x/z polygon: negative when it runs counter-clockwise seen from above. */
export function signedArea(poly: readonly XZ[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

/** Turn of the path a → b → c: negative for a left turn seen from above (the way the outlines run). */
const turn = (a: XZ, b: XZ, c: XZ): number => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);

/** What is wrong with a prism outline (empty when it is fine): 3–12 points, strictly convex, counter-clockwise seen from above. */
export function polygonProblems(poly: readonly XZ[]): string[] {
  if (poly.length < OUTLINE_MIN || poly.length > OUTLINE_MAX) return [`an outline has ${OUTLINE_MIN} to ${OUTLINE_MAX} points, not ${poly.length}`];
  if (poly.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return ['an outline point is not a number'];
  const out: string[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01) out.push(`outline point ${i} repeats the next one`);
  }
  if (out.length) return out;
  const area = signedArea(poly);
  if (Math.abs(area) < 0.01) return ['the outline encloses no area'];
  // strictly convex: every corner turns the same way, and the turns add up to one full turn (a
  // star whose corners all turn one way crosses itself)
  let sign = 0;
  let total = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = poly[(i + 2) % poly.length]!;
    const t = turn(a, b, c);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (Math.abs(t) < 1e-4 * len) return [`the outline is not strictly convex: corner ${(i + 1) % poly.length} is straight`];
    if (sign && Math.sign(t) !== sign) return [`the outline is not convex at corner ${(i + 1) % poly.length} (a shape that is not convex is a union of pieces)`];
    sign = Math.sign(t);
    const h0 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const h1 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = h1 - h0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d;
  }
  if (Math.abs(Math.abs(total) - 2 * Math.PI) > 1e-3) return ['the outline crosses itself'];
  if (area > 0) return ['the outline is wound clockwise seen from above (it must run counter-clockwise)'];
  return [];
}

/** The convex hull of x/z points, counter-clockwise seen from above (Andrew's monotone chain). */
export function hull2(points: readonly XZ[]): XZ[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: XZ, a: XZ, b: XZ): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: XZ[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= EPS) lower.pop();
    lower.push(p);
  }
  const upper: XZ[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= EPS) upper.pop();
    upper.push(p);
  }
  const h = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  // the chain runs with a positive signed area: turn it round
  return h.reverse();
}

/** A face plane of a convex hull: outward unit normal n, n·p = d on it; its corners in order round n. */
export interface HullFace {
  n: Vec3;
  d: number;
  poly: Vec3[];
}

const hullCache = new WeakMap<readonly Vec3[], HullFace[]>();

/**
 * The faces of the convex hull of `points` (planes through three points with every point on one
 * side), each with its corners in order. Small point counts only (≤ 24): it tries every triple.
 */
export function hullFaces(points: readonly Vec3[]): HullFace[] {
  const hit = hullCache.get(points);
  if (hit) return hit;
  const faces: HullFace[] = [];
  const n = points.length;
  const span = Math.max(1, ...points.flatMap((p) => p.map(Math.abs)));
  const tol = 1e-6 * span;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        const a = points[i]!;
        const b = points[j]!;
        const c = points[k]!;
        const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let nn: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const len = Math.hypot(...nn);
        if (len < tol * span) continue;
        nn = [nn[0] / len, nn[1] / len, nn[2] / len];
        let d = nn[0] * a[0] + nn[1] * a[1] + nn[2] * a[2];
        let above = 0;
        let below = 0;
        for (const p of points) {
          const s = nn[0] * p[0] + nn[1] * p[1] + nn[2] * p[2] - d;
          if (s > tol) above++;
          else if (s < -tol) below++;
        }
        if (above && below) continue;
        if (above) {
          nn = [-nn[0], -nn[1], -nn[2]];
          d = -d;
        }
        if (faces.some((f) => Math.abs(f.d - d) < tol && f.n[0] * nn[0] + f.n[1] * nn[1] + f.n[2] * nn[2] > 1 - 1e-9)) continue;
        const on = points.filter((p) => Math.abs(nn[0] * p[0] + nn[1] * p[1] + nn[2] * p[2] - d) <= tol);
        faces.push({ n: nn, d, poly: orderRound(on, nn) });
      }
  hullCache.set(points, faces);
  return faces;
}

/** Points of one plane ordered counter-clockwise seen from outside (along -n), duplicates dropped. */
function orderRound(pts: readonly Vec3[], n: Vec3): Vec3[] {
  const uniq: Vec3[] = [];
  for (const p of pts) if (!uniq.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-9)) uniq.push(p);
  const c: Vec3 = [0, 1, 2].map((k) => uniq.reduce((s, p) => s + p[k]!, 0) / uniq.length) as Vec3;
  // a basis in the plane
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let e1: Vec3 = [ref[1] * n[2] - ref[2] * n[1], ref[2] * n[0] - ref[0] * n[2], ref[0] * n[1] - ref[1] * n[0]];
  const l1 = Math.hypot(...e1);
  e1 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
  const e2: Vec3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  const ang = (p: Vec3): number => {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    return Math.atan2(d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2], d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2]);
  };
  // keep only the corners of the face (drop points inside it or on its edges)
  const ring = uniq.sort((a, b) => ang(a) - ang(b));
  const flat = ring.map((p) => {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    return [d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2], d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2]] as XZ;
  });
  const keep = hull2(flat);
  return ring.filter((_, i) => keep.some((q) => q === flat[i]));
}

/** Volume of the convex hull of `points` (0 when they lie in one plane). */
export function hullVolume(points: readonly Vec3[]): number {
  const faces = hullFaces(points);
  if (faces.length < 4) return 0;
  // sum of pyramids from the first point to every face (fan-triangulated)
  const o = points[0]!;
  let v = 0;
  for (const f of faces) {
    for (let i = 1; i + 1 < f.poly.length; i++) {
      const [a, b, c] = [f.poly[0]!, f.poly[i]!, f.poly[i + 1]!];
      const u: Vec3 = [a[0] - o[0], a[1] - o[1], a[2] - o[2]];
      const w: Vec3 = [b[0] - o[0], b[1] - o[1], b[2] - o[2]];
      const z: Vec3 = [c[0] - o[0], c[1] - o[1], c[2] - o[2]];
      v += Math.abs(u[0] * (w[1] * z[2] - w[2] * z[1]) - u[1] * (w[0] * z[2] - w[2] * z[0]) + u[2] * (w[0] * z[1] - w[1] * z[0])) / 6;
    }
  }
  return v;
}

/** What is wrong with a piece's shape data (empty when it is fine). Boxes, ramps and cylinders only need a size. */
export function primitiveProblems(p: MapPrimitive): string[] {
  if (p.size.some((s) => !(s > 0))) return ['every size is above 0'];
  if (p.kind === 'prism') {
    if (!p.outline) return ['a prism needs an outline'];
    const bad = polygonProblems(p.outline);
    if (bad.length) return bad;
    return fitProblems(p.outline.map(([x, z]) => [x, 0, z] as Vec3), p.size, [0, 2]);
  }
  if (p.kind === 'convex') {
    if (!p.hull || p.hull.length < HULL_MIN || p.hull.length > HULL_MAX) return [`a convex piece has ${HULL_MIN} to ${HULL_MAX} hull points, not ${p.hull?.length ?? 0}`];
    if (p.hull.some((q) => q.some((v) => !Number.isFinite(v)))) return ['a hull point is not a number'];
    if (hullVolume(p.hull) < 0.01) return ['the hull points enclose no volume'];
    return fitProblems(p.hull, p.size, [0, 1, 2]);
  }
  return [];
}

/** Whether local points' bounding box is centred on the origin with full extents `size` (on the given axes). */
function fitProblems(pts: readonly Vec3[], size: Vec3, axes: number[]): string[] {
  const out: string[] = [];
  for (const k of axes) {
    const lo = Math.min(...pts.map((q) => q[k]!));
    const hi = Math.max(...pts.map((q) => q[k]!));
    if (Math.abs(hi - lo - size[k]!) > FIT_TOL) out.push(`size[${k}] is ${size[k]}, the points span ${hi - lo}`);
    else if (Math.abs(hi + lo) > FIT_TOL * 2) out.push(`the points are not centred on pos along axis ${k} (off by ${(hi + lo) / 2})`);
  }
  return out;
}

// ------------------------------------------------------------------ frames

/** Local x/z of a piece → world x/z. */
export function toWorldXZ(p: Pick<MapPrimitive, 'pos' | 'rotY'>, lx: number, lz: number): XZ {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p.pos[0] + lx * c + lz * s, p.pos[2] - lx * s + lz * c];
}

/** World x/z → a piece's local x/z. */
export function toLocalXZ(p: Pick<MapPrimitive, 'pos' | 'rotY'>, x: number, z: number): XZ {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = x - p.pos[0];
  const dz = z - p.pos[2];
  return [dx * c - dz * s, dx * s + dz * c];
}

// ------------------------------------------------------------------ shape queries

/** The points whose convex hull is the piece, in its local frame (box, ramp, prism, convex; a cylinder as a 32-sided prism). */
export function solidPoints(p: MapPrimitive): Vec3[] {
  const [sx, sy, sz] = p.size;
  const [x, y, z] = [sx / 2, sy / 2, sz / 2];
  if (p.kind === 'convex') return p.hull ?? [];
  if (p.kind === 'ramp')
    return [
      [-x, -y, -z],
      [x, -y, -z],
      [-x, -y, z],
      [x, -y, z],
      [-x, y, z],
      [x, y, z],
    ];
  const ring = localOutline(p);
  return [...ring.map(([u, w]) => [u, -y, w] as Vec3), ...ring.map(([u, w]) => [u, y, w] as Vec3)];
}

const outlineCache = new WeakMap<MapPrimitive, XZ[]>();

/** The piece's footprint in its local frame, counter-clockwise seen from above. */
export function localOutline(p: MapPrimitive): XZ[] {
  if (p.kind === 'prism' && p.outline) return p.outline;
  const hit = outlineCache.get(p);
  if (hit) return hit;
  let out: XZ[];
  const [hx, hz] = [p.size[0] / 2, p.size[2] / 2];
  if (p.kind === 'convex') out = hull2((p.hull ?? []).map(([x, , z]) => [x, z] as XZ));
  else if (p.kind === 'cylinder')
    out = Array.from({ length: CYLINDER_SIDES }, (_, i) => {
      const t = (i / CYLINDER_SIDES) * Math.PI * 2;
      return [Math.sin(t) * hx, Math.cos(t) * hx] as XZ;
    });
  else
    out = [
      [-hx, -hz],
      [-hx, hz],
      [hx, hz],
      [hx, -hz],
    ];
  outlineCache.set(p, out);
  return out;
}

/** The piece's footprint in world x/z, counter-clockwise seen from above (a cylinder as 32 sides). */
export function footprintOf(p: MapPrimitive): XZ[] {
  return localOutline(p).map(([x, z]) => toWorldXZ(p, x, z));
}

/** Whether the outward signed distance from every edge of a local convex outline is at most `margin`. */
function inOutline(ring: readonly XZ[], lx: number, lz: number, margin: number): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const n = edgeNormal(a, b);
    if ((lx - a[0]) * n[0] + (lz - a[1]) * n[1] > margin + EPS) return false;
  }
  return true;
}

/**
 * Whether world (x, z) lies in the piece's footprint grown by `margin` (shrunk for a negative
 * one): boxes and ramps by their box, cylinders round, prisms and convex pieces by their outline.
 */
export function containsXZ(p: MapPrimitive, x: number, z: number, margin = 0): boolean {
  const [lx, lz] = toLocalXZ(p, x, z);
  if (p.kind === 'cylinder') return Math.hypot(lx, lz) <= p.size[0] / 2 + margin;
  if (hasOutline(p)) return inOutline(localOutline(p), lx, lz, margin);
  return Math.abs(lx) <= p.size[0] / 2 + margin && Math.abs(lz) <= p.size[2] / 2 + margin;
}

/**
 * The solid's vertical extent at world (x, z): [bottom, top], or null outside its footprint. Flat
 * for boxes, cylinders and prisms; a ramp's top follows its slope; a convex piece's both faces.
 */
export function heightRangeAt(p: MapPrimitive, x: number, z: number): [number, number] | null {
  if (!containsXZ(p, x, z)) return null;
  const bottom = p.pos[1] - p.size[1] / 2;
  const top = p.pos[1] + p.size[1] / 2;
  if (p.kind === 'ramp') {
    const [, lz] = toLocalXZ(p, x, z);
    return [bottom, bottom + p.size[1] * Math.min(1, Math.max(0, (lz + p.size[2] / 2) / p.size[2]))];
  }
  if (p.kind !== 'convex') return [bottom, top];
  const [lx, lz] = toLocalXZ(p, x, z);
  let lo = -Infinity;
  let hi = Infinity;
  for (const f of hullFaces(p.hull ?? [])) {
    if (Math.abs(f.n[1]) < 1e-9) continue;
    const y = (f.d - f.n[0] * lx - f.n[2] * lz) / f.n[1];
    if (f.n[1] > 0) hi = Math.min(hi, y);
    else lo = Math.max(lo, y);
  }
  if (!(lo <= hi + EPS)) return null;
  return [p.pos[1] + lo, p.pos[1] + hi];
}

/** Whether a world point lies inside the piece's volume. */
export function containsPoint(p: MapPrimitive, q: Vec3): boolean {
  const r = heightRangeAt(p, q[0], q[2]);
  return !!r && q[1] >= r[0] && q[1] <= r[1];
}

/** The narrowest width of the piece's footprint (box: its short side; cylinder: its diameter; else rotating calipers). */
export function minWidthOf(p: MapPrimitive): number {
  if (p.kind === 'cylinder') return p.size[0];
  if (!hasOutline(p)) return Math.min(p.size[0], p.size[2]);
  return outlineMinWidth(localOutline(p));
}

/** The narrowest width of a convex x/z outline (rotating calipers over its edges). */
export function outlineMinWidth(ring: readonly XZ[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let far = 0;
    for (const q of ring) far = Math.max(far, Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / len);
    best = Math.min(best, far);
  }
  return best;
}

/** Area of the piece's footprint (m²). */
export function footprintArea(p: MapPrimitive): number {
  return Math.abs(signedArea(localOutline(p))) / 2;
}

/** A side of a piece's footprint: its ends (world x/z, counter-clockwise round the piece) and outward normal. */
export interface SideFace {
  a: XZ;
  b: XZ;
  n: XZ;
  len: number;
  /** Centre of the side (x, z). */
  c: XZ;
  /** The normal as a heading in degrees (0 = +z, 90 = +x). */
  yaw: number;
}

/** The sides of a box, ramp or prism footprint in world x/z (a cylinder's 32, a convex piece's outline). */
export function sideFaces(p: MapPrimitive): SideFace[] {
  const ring = footprintOf(p);
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = edgeNormal(a, b);
    return { a, b, n, len, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], yaw: (Math.atan2(n[0], n[1]) * 180) / Math.PI };
  });
}

/** A convex x/z polygon (counter-clockwise seen from above) grown outward by `d` (shrunk for d < 0), corners mitred. */
export function offsetOutline(ring: readonly XZ[], d: number): XZ[] {
  const n = ring.length;
  const normals = ring.map((a, i) => edgeNormal(a, ring[(i + 1) % n]!));
  return ring.map((p, i) => {
    const n0 = normals[(i + n - 1) % n]!;
    const n1 = normals[i]!;
    const m: XZ = [n0[0] + n1[0], n0[1] + n1[1]];
    const k = d / (1 + n0[0] * n1[0] + n0[1] * n1[1]);
    return [p[0] + m[0] * k, p[1] + m[1] * k] as XZ;
  });
}

/**
 * The shape fields of a piece mirrored across x = 0, for a mirror that also negates pos x and
 * rotY: local x is negated (a reflection turns rotY into -rotY), and the outline is turned round
 * to keep its winding. Empty for boxes, ramps and cylinders.
 */
export function mirrorShapeX(p: MapPrimitive): Pick<MapPrimitive, 'outline' | 'hull'> {
  return {
    ...(p.outline ? { outline: p.outline.map(([x, z]) => [-x, z] as XZ).reverse() } : {}),
    ...(p.hull ? { hull: p.hull.map(([x, y, z]) => [-x, y, z] as Vec3) } : {}),
  };
}

/** Convex polygon clipped to a rectangle (Sutherland–Hodgman). */
export function clipToRect(poly: readonly XZ[], r: RectXZ): XZ[] {
  const planes: [(p: XZ) => number][] = [[(p) => p[0] - r.minX], [(p) => r.maxX - p[0]], [(p) => p[1] - r.minZ], [(p) => r.maxZ - p[1]]];
  let out = poly.slice();
  for (const [d] of planes) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i]!;
      const b = inp[(i + 1) % inp.length]!;
      const da = d(a);
      const db = d(b);
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    if (!out.length) break;
  }
  return out;
}
