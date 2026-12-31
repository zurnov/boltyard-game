// Flush faces between map pieces. Two pieces whose faces lie in one plane, face the same way and
// overlap (a roof slab flush with the building top under it, a trim flush with the wall it runs
// along) flicker as the camera moves: the depth buffer cannot tell which is in front. The map
// data is the colliders the sim uses and stays as it is; MapView draws every piece from a render
// copy in which the smaller of each such pair of faces is drawn FLUSH_STEP further in, behind the
// larger surface. Drawn pieces stay inside their colliders, and no face moves toward dressing
// placed in front of it.

import type { MapPrimitive } from '../../../shared/maps/types';
import { rampVertices } from '../../../shared/maps/types';
import { containsPoint, edgeNormal, hasOutline, hullFaces, localOutline, minWidthOf, toWorldXZ, type XZ } from '../../../shared/maps/solids';

/** How far a flush face is drawn in: clear of the depth buffer's resolution across a large map. */
export const FLUSH_STEP = 0.025;
/** Faces closer than this (metres) count as one plane. */
const PLANE_TOL = 0.01;
/** Overlaps smaller than this (m²) are ignored: edges and corners that only touch. */
const MIN_AREA = 0.01;

type V3 = [number, number, number];
type V2 = [number, number];

/**
 * A face a render copy can push out: a box face, a ramp's sides, back and bottom, a cylinder or
 * prism cap, a prism's side `e<i>` (outline edge i). null: one that cannot move (a ramp's slope, a
 * cylinder's side, a convex piece's faces).
 */
type Side = 'x-' | 'x+' | 'y-' | 'y+' | 'z-' | 'z+' | `e${number}` | null;

interface Face {
  piece: number;
  side: Side;
  poly: V3[];
  n: V3;
  d: number;
  area: number;
  /** World bounds of the polygon: min xyz, max xyz. */
  lo: V3;
  hi: V3;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Local → world (yaw convention of shared/math.ts: rotY 90 makes local +Z face +X). */
function worldOf(p: MapPrimitive): (l: V3) => V3 {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return ([x, y, z]) => [p.pos[0] + x * c + z * s, p.pos[1] + y, p.pos[2] - x * s + z * c];
}

function faceOf(piece: number, side: Side, poly: V3[], centre: V3): Face | null {
  // Newell normal (robust for any planar polygon), turned outward
  let n: V3 = [0, 0, 0];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])];
  }
  const len = Math.hypot(...n);
  if (len < 1e-9) return null;
  n = [n[0] / len, n[1] / len, n[2] / len];
  if (dot(n, sub(poly[0]!, centre)) < 0) {
    n = [-n[0], -n[1], -n[2]];
    poly = [...poly].reverse();
  }
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const q of poly)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, q[k]!);
      hi[k] = Math.max(hi[k]!, q[k]!);
    }
  return { piece, side, poly, n, d: dot(n, poly[0]!), area: len / 2, lo, hi };
}

function facesOf(p: MapPrimitive, piece: number): Face[] {
  const w = worldOf(p);
  const [sx, sy, sz] = p.size;
  const out: (Face | null)[] = [];
  const centre = w([0, 0, 0]);
  if (p.kind === 'box') {
    const [x, y, z] = [sx / 2, sy / 2, sz / 2];
    const q = (pts: V3[]): V3[] => pts.map(w);
    out.push(
      faceOf(piece, 'x-', q([[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]]), centre),
      faceOf(piece, 'x+', q([[x, -y, -z], [x, y, -z], [x, y, z], [x, -y, z]]), centre),
      faceOf(piece, 'y-', q([[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]]), centre),
      faceOf(piece, 'y+', q([[-x, y, -z], [-x, y, z], [x, y, z], [x, y, -z]]), centre),
      faceOf(piece, 'z-', q([[-x, -y, -z], [-x, y, -z], [x, y, -z], [x, -y, -z]]), centre),
      faceOf(piece, 'z+', q([[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]]), centre),
    );
  } else if (p.kind === 'ramp') {
    const v = rampVertices(p.size).map((l) => w(l as V3));
    // centroid of the wedge (inside it, for the outward test)
    const c: V3 = [0, 1, 2].map((k) => v.reduce((s, q) => s + q[k]!, 0) / v.length) as V3;
    out.push(
      faceOf(piece, 'y-', [v[0]!, v[1]!, v[3]!, v[2]!], c),
      faceOf(piece, 'z+', [v[2]!, v[3]!, v[5]!, v[4]!], c),
      faceOf(piece, 'x-', [v[0]!, v[2]!, v[4]!], c),
      faceOf(piece, 'x+', [v[1]!, v[5]!, v[3]!], c),
      faceOf(piece, null, [v[0]!, v[4]!, v[5]!, v[1]!], c),
    );
  } else if (p.kind === 'prism') {
    // caps move (size[1]); each upright side moves on its own (growEdge)
    const ring = localOutline(p);
    const at = (y: number): V3[] => ring.map(([x, z]) => w([x, y, z]));
    const lo = at(-sy / 2);
    const hi = at(sy / 2);
    out.push(faceOf(piece, 'y-', lo, centre), faceOf(piece, 'y+', hi, centre));
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      out.push(faceOf(piece, `e${i}`, [lo[i]!, lo[j]!, hi[j]!, hi[i]!], centre));
    }
  } else if (p.kind === 'convex') {
    for (const f of hullFaces(p.hull ?? [])) out.push(faceOf(piece, null, f.poly.map((l) => w(l)), centre));
  } else {
    const r = sx / 2;
    const ring = (y: number): V3[] => Array.from({ length: 24 }, (_, i) => w([Math.cos((i / 24) * Math.PI * 2) * r, y, Math.sin((i / 24) * Math.PI * 2) * r]));
    out.push(faceOf(piece, 'y-', ring(-sy / 2), centre), faceOf(piece, 'y+', ring(sy / 2), centre));
  }
  return out.filter((f): f is Face => !!f);
}

function area2(poly: readonly V2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Sutherland–Hodgman: `subject` clipped by the convex counter-clockwise `clip`. */
function clip(subject: V2[], clipPoly: readonly V2[]): V2[] {
  let out = subject;
  for (let i = 0; i < clipPoly.length && out.length; i++) {
    const a = clipPoly[i]!;
    const b = clipPoly[(i + 1) % clipPoly.length]!;
    const side = (p: V2): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  return out;
}

/** Whether a world point lies inside piece `p` (its collider volume). */
function inside(p: MapPrimitive, q: V3): boolean {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = q[0] - p.pos[0];
  const dz = q[2] - p.pos[2];
  const x = dx * c - dz * s;
  const z = dx * s + dz * c;
  const y = q[1] - p.pos[1];
  const [hx, hy, hz] = [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
  if (Math.abs(y) >= hy) return false;
  if (hasOutline(p)) return containsPoint(p, q);
  if (p.kind === 'cylinder') return Math.hypot(x, z) < hx;
  if (Math.abs(x) >= hx || Math.abs(z) >= hz) return false;
  // a ramp rises from 0 at local -z to its height at +z
  return p.kind !== 'ramp' || y + hy < ((z + hz) / (2 * hz)) * 2 * hy;
}

/** The overlap of two faces in one plane: its area (m²) and points in it (world), or null. */
function overlap(f: Face, g: Face): { area: number; points: V3[] } | null {
  const n = f.n;
  const ax = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
  const [i, j] = ax === 0 ? [1, 2] : ax === 1 ? [2, 0] : [0, 1];
  const flat = (face: Face): V2[] => {
    const p = face.poly.map((q) => [q[i]!, q[j]!] as V2);
    return area2(p) < 0 ? p.reverse() : p;
  };
  const a = flat(f);
  const b = flat(g);
  const lo = (p: V2[], k: 0 | 1): number => Math.min(...p.map((q) => q[k]));
  const hi = (p: V2[], k: 0 | 1): number => Math.max(...p.map((q) => q[k]));
  if (hi(a, 0) <= lo(b, 0) || hi(b, 0) <= lo(a, 0) || hi(a, 1) <= lo(b, 1) || hi(b, 1) <= lo(a, 1)) return null;
  const c = clip(a, b);
  if (c.length < 3) return null;
  // the centroid and the corners pulled a fifth of the way in to it, lifted back onto the plane
  const cx = c.reduce((t, q) => t + q[0], 0) / c.length;
  const cy = c.reduce((t, q) => t + q[1], 0) / c.length;
  const lift = (u: number, v: number): V3 => {
    const w: V3 = [0, 0, 0];
    w[i] = u;
    w[j] = v;
    w[ax] = (f.d - n[i]! * u - n[j]! * v) / n[ax]!;
    return w;
  };
  return { area: Math.abs(area2(c)) / Math.abs(n[ax]), points: [lift(cx, cy), ...c.map((q) => lift(q[0] + (cx - q[0]) * 0.2, q[1] + (cy - q[1]) * 0.2))] };
}

interface Pair {
  f: Face;
  g: Face;
  area: number;
}

/**
 * Flush pairs nobody can see are left alone: the undersides at the bottom of the world, and an
 * overlap with a third solid piece standing in front of all of it.
 */
function flushPairs(prims: readonly MapPrimitive[]): Pair[] {
  const floor = Math.min(...prims.map((p) => p.pos[1] - p.size[1] / 2));
  const faces = prims.flatMap((p, i) => facesOf(p, i)).filter((f) => !(f.n[1] < -0.9 && f.d * -1 <= floor + PLANE_TOL));
  // bucket by rounded normal and plane offset; neighbouring offset buckets are checked too
  const key = (f: Face, k: number): string => `${Math.round(f.n[0] * 100)},${Math.round(f.n[1] * 100)},${Math.round(f.n[2] * 100)}|${k}`;
  const slot = (f: Face): number => Math.floor(f.d / PLANE_TOL);
  const buckets = new Map<string, Face[]>();
  for (const f of faces) {
    const k = key(f, slot(f));
    const list = buckets.get(k);
    if (list) list.push(f);
    else buckets.set(k, [f]);
  }
  const pairs: Pair[] = [];
  for (const f of faces) {
    for (const dk of [0, 1]) {
      for (const g of buckets.get(key(f, slot(f) + dk)) ?? []) {
        if (g.piece === f.piece || (dk === 0 && g.piece < f.piece)) continue;
        if (dot(f.n, g.n) < 0.99995 || Math.abs(f.d - g.d) > PLANE_TOL) continue;
        if (f.hi[0] < g.lo[0] - PLANE_TOL || g.hi[0] < f.lo[0] - PLANE_TOL || f.hi[1] < g.lo[1] - PLANE_TOL || g.hi[1] < f.lo[1] - PLANE_TOL || f.hi[2] < g.lo[2] - PLANE_TOL || g.hi[2] < f.lo[2] - PLANE_TOL) continue;
        const o = overlap(f, g);
        if (!o || o.area <= MIN_AREA) continue;
        const hidden = o.points.every((q) => {
          const out: V3 = [q[0] + f.n[0] * 0.03, q[1] + f.n[1] * 0.03, q[2] + f.n[2] * 0.03];
          return prims.some((p, k) => k !== f.piece && k !== g.piece && p.solid !== false && inside(p, out));
        });
        if (!hidden) pairs.push(f.piece < g.piece ? { f, g, area: o.area } : { f: g, g: f, area: o.area });
      }
    }
  }
  return pairs;
}

/** Pairs of pieces (indices a < b) with a face in one plane, facing the same way, overlapping by `area` m². */
export function flushFaces(prims: readonly MapPrimitive[]): { a: number; b: number; area: number }[] {
  return flushPairs(prims).map(({ f, g, area }) => ({ a: f.piece, b: g.piece, area }));
}

/**
 * A copy of prism `p` with side `i` of its outline moved out by `d` metres (in, for d < 0): the
 * ends of that edge slide along the sides next to it (so the other sides keep their lines and a
 * side moved in stays inside the collider), then the copy is centred on its outline again (pos and
 * size stay the outline's bounding box).
 */
function growEdge(p: MapPrimitive, i: number, d: number): MapPrimitive {
  const src = localOutline(p);
  const k = src.length;
  const ring = src.map((q) => [...q] as XZ);
  const a = src[i]!;
  const b = src[(i + 1) % k]!;
  const n = edgeNormal(a, b);
  /** Corner `j` slid toward its neighbour `to` until it lies d out along n. */
  const slide = (j: number, to: XZ): void => {
    const q = src[j]!;
    const e: XZ = [to[0] - q[0], to[1] - q[1]];
    const el = Math.hypot(e[0], e[1]);
    const along = (n[0] * e[0] + n[1] * e[1]) / el;
    // (a neighbour side square to n gives no slide: then the corner moves along n)
    const u = Math.abs(along) > 1e-6 ? d / along : NaN;
    ring[j] = Number.isFinite(u) ? [q[0] + (e[0] / el) * u, q[1] + (e[1] / el) * u] : [q[0] + n[0] * d, q[1] + n[1] * d];
  };
  slide(i, src[(i + k - 1) % k]!);
  slide((i + 1) % k, src[(i + 2) % k]!);
  const xs = ring.map((q) => q[0]);
  const zs = ring.map((q) => q[1]);
  const c: XZ = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const [wx, wz] = toWorldXZ(p, c[0], c[1]);
  return {
    ...p,
    pos: [wx, p.pos[1], wz],
    size: [Math.max(...xs) - Math.min(...xs), p.size[1], Math.max(...zs) - Math.min(...zs)],
    outline: ring.map(([x, z]) => [x - c[0], z - c[1]] as XZ),
  };
}

/** A copy of `p` with its `side` face moved out by `d` metres (in, for d < 0). */
function grow(p: MapPrimitive, side: Exclude<Side, null>, d: number): MapPrimitive {
  if (side[0] === 'e') return growEdge(p, Number(side.slice(1)), d);
  const axis = side[0] === 'x' ? 0 : side[0] === 'y' ? 1 : 2;
  const sign = side[1] === '+' ? 1 : -1;
  const size: V3 = [...p.size];
  size[axis] += d;
  // the centre moves half the growth toward that face (local axis → world)
  const local: V3 = [0, 0, 0];
  local[axis] = (sign * d) / 2;
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const pos: V3 = [p.pos[0] + local[0] * c + local[2] * s, p.pos[1] + local[1], p.pos[2] - local[0] * s + local[2] * c];
  return { ...p, pos, size };
}

/**
 * The pieces as MapView draws them: where two faces are flush, the smaller one is drawn
 * FLUSH_STEP further in (two steps where a third face in that plane already took the first; out
 * instead where the piece is too thin to give). Same length and order as `prims`; untouched
 * pieces are the same objects. Repeats a few times, for a face that meets a third piece's.
 */
export function renderPrimitives(prims: readonly MapPrimitive[]): MapPrimitive[] {
  let out = [...prims];
  for (let pass = 0; pass < 4; pass++) {
    const pairs = flushPairs(out);
    if (!pairs.length) break;
    // faces that cannot move (a ramp's slope, a cylinder's side) keep their plane; then larger first
    const faceKey = (f: Face): string => `${f.piece}|${f.side}|${f.n.map((v) => v.toFixed(3)).join(',')}`;
    const byKey = new Map<string, Face>();
    const near = new Map<string, Set<string>>();
    for (const { f, g } of pairs) {
      const a = faceKey(f);
      const b = faceKey(g);
      byKey.set(a, f);
      byKey.set(b, g);
      (near.get(a) ?? near.set(a, new Set()).get(a)!).add(b);
      (near.get(b) ?? near.set(b, new Set()).get(b)!).add(a);
    }
    const order = [...byKey.keys()].sort((a, b) => {
      const fa = byKey.get(a)!;
      const fb = byKey.get(b)!;
      if (!fa.side !== !fb.side) return fa.side ? 1 : -1;
      return fb.area - fa.area || fa.piece - fb.piece;
    });
    // each face takes the lowest step none of the faces it overlaps has taken
    const step = new Map<string, number>();
    for (const k of order) {
      const taken = new Set([...near.get(k)!].map((o) => step.get(o)).filter((v) => v !== undefined));
      let s = 0;
      while (taken.has(s)) s++;
      step.set(k, s);
    }
    for (const [k, s] of step) {
      const f = byKey.get(k)!;
      if (s === 0 || !f.side) continue;
      const q = out[f.piece]!;
      // (in, unless the piece is too thin to give: a prism side by the outline's narrowest width)
      const room = f.side[0] === 'e' ? minWidthOf(q) : q.size[f.side[0] === 'x' ? 0 : f.side[0] === 'y' ? 1 : 2]!;
      out[f.piece] = grow(q, f.side, room - s * FLUSH_STEP >= 0.02 ? -s * FLUSH_STEP : s * FLUSH_STEP);
    }
  }
  return out;
}
