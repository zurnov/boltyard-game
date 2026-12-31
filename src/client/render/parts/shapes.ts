// Geometry kit for robot parts: rounded / bevelled primary forms and small detail
// generators. Every function returns a BufferGeometry in local space with
// `userData.edge` telling the Kit how to derive the chipped-edge factor from local normals:
//   'box'  — axis-aligned box-like (bevels are where the normal is between axes)
//   'lathe'— revolved around Y (bevels are between axial and radial)
//   'extrude' — extruded along Z
//   'none' — no edges (spheres, cables)

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export type EdgeKind = 'box' | 'lathe' | 'extrude' | 'none';
const tag = <T extends THREE.BufferGeometry>(g: T, edge: EdgeKind): T => {
  g.userData.edge = edge;
  return g;
};

export type P2 = [number, number];

const ni = (g: THREE.BufferGeometry): THREE.BufferGeometry => (g.index ? g.toNonIndexed() : g);

/**
 * Build quality: `low` builds the low detail level and shadow proxy (fewer segments); `far` (set
 * together with `low`) the far level for robots under ~100 px tall: plain boxes and cylinders,
 * no bevels, the fewest segments that still read as round.
 */
export const quality = { low: false, far: false };
const q = (seg: number, min = 5, f = 0.45): number => (quality.far ? Math.max(Math.min(min, 6), Math.round(seg * f * 0.6)) : quality.low ? Math.max(min, Math.round(seg * f)) : seg);

/**
 * Rounded box. One segment per face side: every edge gets a two-step bevel with smooth normals,
 * corners a 2×2 patch. (Two segments made each bevel four steps for 300 triangles a box against
 * 108, with no visible difference at garage distance.)
 */
export function roundedBox(w: number, h: number, d: number, r?: number, _seg = 1): THREE.BufferGeometry {
  if (quality.far) return tag(new THREE.BoxGeometry(w, h, d), 'box');
  const seg = 1;
  const rr = Math.min(r ?? Math.min(w, h, d) * 0.18, Math.min(w, h, d) / 2 - 1e-3);
  return tag(new RoundedBoxGeometry(w, h, d, seg, Math.max(0.002, rr)), 'box');
}

/** Largest gap (m) a round outline may leave between its polygon and the true circle. */
const SAGITTA = 0.005;

/** Largest gap (m) the low level's round bodies may leave inside the full level's surface. */
const LOW_SAGITTA = 0.008;

/** Segments (a multiple of 4, at least 8) keeping a polygon of radius `r` within `sag` of the circle. */
function sagSegments(r: number, sag: number): number {
  const need = r > sag ? Math.ceil(Math.PI / Math.acos(1 - sag / r)) : 1;
  return Math.max(8, Math.ceil(need / 4) * 4);
}

/**
 * Radial segments for a round shape of radius `r` (m, after scaling): no more than `seg`, and no
 * more than keep the polygon within SAGITTA of the circle (4 mm: about a device pixel at
 * garage distance, less in the gallery; smooth normals hide the facets inside the outline). Even, at least 6. Big shapes keep what they asked for.
 */
export function radialSegments(r: number, seg: number): number {
  // a multiple of 4 keeps a vertex on each axis, so the outline's extents (bounding box) hold
  const need = r > SAGITTA ? Math.ceil(Math.PI / Math.acos(1 - SAGITTA / r)) : 1;
  return Math.min(seg, Math.max(8, Math.ceil(need / 4) * 4));
}

/**
 * Lathe from a [radius, y] profile (bottom to top). Duplicate a point for a hard crease.
 * `scale`: the largest scale the Kit applies to it (segment count follows the drawn radius);
 * Infinity keeps `seg` exactly.
 */
export function lathe(profile: P2[], seg = 18, phi0 = 0, phiLen = Math.PI * 2, scale = 1): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y));
  const rMax = Math.max(...pts.map((v) => v.x)) * scale;
  const full = phiLen >= Math.PI * 2 - 1e-6;
  let segs = full ? radialSegments(rMax, q(seg, 6)) : q(seg, 6);
  // low level: a big round body (shells, hulls: 45 cm radius and up) keeps enough segments that its
  // facets sag no more than LOW_SAGITTA inside the full surface, or details mounted flush on it
  // (gauges, stencils) poke through at the switch
  if (full && quality.low && !quality.far && rMax >= 0.45) segs = Math.max(segs, Math.min(seg, sagSegments(rMax, LOW_SAGITTA)));
  const g = tag(new THREE.LatheGeometry(pts, segs, phi0, phiLen), 'lathe');
  // Chipped-edge factor from profile curvature: sharp turns in the profile are rims.
  const n = pts.length;
  const per = new Float32Array(n);
  for (let j = 1; j < n - 1; j++) {
    const a = pts[j]!.clone().sub(pts[j - 1]!);
    const b = pts[j + 1]!.clone().sub(pts[j]!);
    if (a.lengthSq() < 1e-10 || b.lengthSq() < 1e-10) continue;
    const ang = Math.acos(THREE.MathUtils.clamp(a.normalize().dot(b.normalize()), -1, 1));
    // convex turns only (profile runs bottom → top around the outside)
    const cross = a.x * b.y - a.y * b.x;
    per[j] = cross > 0 ? THREE.MathUtils.smoothstep(ang, 0.4, 1.0) : 0;
  }
  const count = g.getAttribute('position').count;
  const e = new Float32Array(count);
  for (let i = 0; i < count; i++) e[i] = per[i % n]!;
  g.setAttribute('edgeSrc', new THREE.BufferAttribute(e, 1));
  return g;
}

/** Profile of a cylinder with rounded (bevelled) top and bottom edges, centred on y=0. */
export function canProfile(rBot: number, rTop: number, h: number, bevel: number, steps = 2, capTop = true, capBot = true): P2[] {
  const b = Math.min(bevel, h / 2 - 1e-3, Math.min(rBot, rTop) - 1e-3);
  const out: P2[] = [];
  const y0 = -h / 2;
  const y1 = h / 2;
  if (capBot) out.push([0, y0]);
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    out.push([rBot - b + Math.sin(a) * b, y0 + b - Math.cos(a) * b]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    out.push([rTop - b + Math.cos(a) * b, y1 - b + Math.sin(a) * b]);
  }
  if (capTop) out.push([0, y1]);
  return out;
}

/** Bevelled cylinder along Y, centred. */
export function can(rBot: number, rTop: number, h: number, bevel?: number, seg = 18): THREE.BufferGeometry {
  const small = Math.max(rBot, rTop) < 0.09;
  const b = bevel ?? Math.min(rBot, rTop, h) * 0.15;
  if (quality.far)
    return lathe(
      [
        [0, -h / 2],
        [rBot, -h / 2],
        [rTop, h / 2],
        [0, h / 2],
      ],
      seg,
    );
  // bevel steps: two only where a bevel is big enough to show its facets
  return lathe(canProfile(rBot, rTop, h, b, small || quality.low ? 1 : quarterSegments(b, 2)), small ? Math.min(seg, 10) : seg);
}

/** Ring/tube band (hollow cylinder) with rounded lips, along Y, centred. */
/** `scale`: as for lathe (Infinity keeps `seg` exactly: round shapes the eye reads as circles). */
export function ring(rOuter: number, rInner: number, h: number, seg = 20, scale = 1): THREE.BufferGeometry {
  const t = (rOuter - rInner) / 2;
  const b = Math.min(t, h / 2) * 0.9;
  const p: P2[] = [];
  const steps = 1;
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI + (i / steps) * (Math.PI / 2);
    p.push([rInner + b + Math.cos(a) * b, -h / 2 + b + Math.sin(a) * b]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * (Math.PI / 2);
    p.push([rOuter - b + Math.cos(a) * b, -h / 2 + b + Math.sin(a) * b]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    p.push([rOuter - b + Math.cos(a) * b, h / 2 - b + Math.sin(a) * b]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 + (i / steps) * (Math.PI / 2);
    p.push([rInner + b + Math.cos(a) * b, h / 2 - b + Math.sin(a) * b]);
  }
  p.push(p[0]!);
  return lathe(p, seg, 0, Math.PI * 2, scale);
}

export function sphere(r: number, ws = 16, hs = 10, thetaLen = Math.PI, scale = 1): THREE.BufferGeometry {
  let w = radialSegments(r * scale, q(ws, 6));
  let hq = q(hs, 3, 0.5);
  // low level: a big ball (15 cm radius and up: eyeballs, domes) keeps its facets within LOW_SAGITTA
  // of the full surface, so what sits just under it (a pupil) stays under it
  // (half the sag per direction: a ball's facets sag both ways at once; `scale` Infinity = exact
  // segment counts, left alone)
  if (quality.low && !quality.far && scale !== Infinity && r * scale >= 0.2) {
    w = Math.max(w, Math.min(ws, sagSegments(r * scale, LOW_SAGITTA / 2)));
    hq = Math.max(hq, Math.min(hs, Math.ceil(w / 2)));
  }
  let h = Math.max(3, Math.min(hq, Math.round((w * thetaLen) / (Math.PI * 2)) + 1));
  if (thetaLen >= Math.PI - 1e-6 && h % 2) h++; // full sphere: keep a ring on the equator
  return tag(new THREE.SphereGeometry(r, w, h, 0, Math.PI * 2, 0, thetaLen), 'none');
}

export function torus(R: number, r: number, radial = 8, tubular = 22, arc = Math.PI * 2): THREE.BufferGeometry {
  // Three's torus lies in XY; rotate so it lies in XZ (around Y) like lathe parts.
  const full = arc >= Math.PI * 2 - 1e-6;
  const tub = full ? radialSegments(R, q(tubular, 8)) : arcSegments(R, arc, q(tubular, 8));
  const g = new THREE.TorusGeometry(R, r, quality.far ? 3 : quality.low ? 4 : radial, tub, arc);
  g.rotateX(Math.PI / 2);
  return tag(g, 'none');
}

export function capsule(r: number, len: number, cap = 4, radial = 10): THREE.BufferGeometry {
  return tag(new THREE.CapsuleGeometry(r, len, quality.low ? 2 : cap, q(radial, 6, 0.6)), 'none');
}

/** Tube through points (Catmull-Rom). */
export function tube(points: THREE.Vector3[] | [number, number, number][], r: number, tubular = 20, radial = 6, closed = false): THREE.BufferGeometry {
  const v = points.map((p) => (p instanceof THREE.Vector3 ? p : new THREE.Vector3(p[0], p[1], p[2])));
  const curve = new THREE.CatmullRomCurve3(v, closed, 'catmullrom', 0.5);
  // a straight run needs one segment along it; thin tubes only the sides their radius needs
  const straight = !closed && v.length >= 2 && v.every((p) => p.clone().sub(v[0]!).cross(v[v.length - 1]!.clone().sub(v[0]!)).lengthSq() < 1e-12);
  const along = straight ? 1 : q(tubular, 4);
  const around = quality.far ? 3 : quality.low ? 4 : arcSegments(r, Math.PI * 2, radial);
  return tag(new THREE.TubeGeometry(curve, along, r, around, closed), 'none');
}

/** A sagging cable between two points. */
export function cable(a: [number, number, number], b: [number, number, number], r: number, sag = 0.08, seg = 8): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    pts.push(new THREE.Vector3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * sag, a[2] + (b[2] - a[2]) * t));
  }
  return tube(pts, r, seg, 5);
}

/** Coil spring along Y from y=0 to y=h. */
export function spring(r: number, h: number, turns: number, wire: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  // points per turn: as many as the coil radius needs, at most 9
  const perTurn = quality.low ? 9 : Math.max(6, arcSegments(r, Math.PI * 2, 10) - 1);
  const n = Math.max(8, Math.round(turns * perTurn));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * r, t * h, Math.sin(a) * r));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return tag(new THREE.TubeGeometry(curve, n, wire, 4, false), 'none');
}

/** Rounded rectangle 2D shape centred on the origin. */
export function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  const rr = Math.min(r, w / 2, h / 2);
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  return s;
}

/** Polygon with rounded corners (radius per corner or one for all). */
export function roundedPolyShape(pts: P2[], radius: number | number[]): THREE.Shape {
  const s = new THREE.Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const prev = pts[(i + n - 1) % n]!;
    const next = pts[(i + 1) % n]!;
    const r = Array.isArray(radius) ? (radius[i] ?? 0) : radius;
    const d1 = Math.hypot(prev[0] - p[0], prev[1] - p[1]);
    const d2 = Math.hypot(next[0] - p[0], next[1] - p[1]);
    const rr = Math.min(r, d1 / 2.05, d2 / 2.05);
    const a: P2 = [p[0] + ((prev[0] - p[0]) / d1) * rr, p[1] + ((prev[1] - p[1]) / d1) * rr];
    const b: P2 = [p[0] + ((next[0] - p[0]) / d2) * rr, p[1] + ((next[1] - p[1]) / d2) * rr];
    if (i === 0) s.moveTo(a[0], a[1]);
    else s.lineTo(a[0], a[1]);
    s.quadraticCurveTo(p[0], p[1], b[0], b[1]);
  }
  s.closePath();
  return s;
}

/** Segments along an arc of radius R and angle `arc` (rad), within SAGITTA; even, at least 4, ≤ max. */
export function arcSegments(R: number, arc: number, max: number): number {
  if (!(R > SAGITTA)) return Math.min(max, 4);
  const need = Math.ceil(arc / (2 * Math.acos(1 - SAGITTA / R)));
  return Math.min(max, Math.max(4, need + (need % 2)));
}

/** Segments for a 90° round of radius `r` that keep it within SAGITTA of the true arc (≤ `max`). */
export function quarterSegments(r: number, max: number): number {
  if (!(r > SAGITTA)) return 1;
  return Math.min(max, Math.max(1, Math.ceil(Math.PI / 2 / (2 * Math.acos(1 - SAGITTA / r)))));
}

/**
 * Extrude a 2D shape (in XY) along Z with a rounded bevel; centred on z=0. `cornerRadius`: the
 * largest rounded-corner radius in the shape, when known (corners then get only the segments
 * they need, at least 2).
 */
export function extrude(shape: THREE.Shape, depth: number, bevel = 0.03, curveSegments = 6, bevelSegments = 2, cornerRadius?: number): THREE.BufferGeometry {
  const b = quality.far ? 0 : Math.min(bevel, depth / 2 - 1e-3);
  if (cornerRadius !== undefined) curveSegments = Math.max(2, quarterSegments(cornerRadius, curveSegments));
  bevelSegments = quarterSegments(b, bevelSegments);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(1e-3, depth - b * 2),
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b * 0.9,
    bevelOffset: -b * 0.9,
    bevelSegments: quality.low ? 1 : bevelSegments,
    curveSegments: quality.far ? 1 : quality.low ? 2 : curveSegments,
  });
  g.translate(0, 0, -(depth - b * 2) / 2);
  g.computeVertexNormals();
  return tag(g, 'extrude');
}

/**
 * Hex bolt head along Y (sits on y=0, height h): six sides and a flat hexagonal top, 16
 * triangles. The top rim shares smoothed normals between side and top (rounded-looking rim,
 * like the old chamfer ring) and is marked as an edge for paint chips.
 */
export function hexBolt(r: number, h = r * 0.6): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const edge: number[] = [];
  const rim = new THREE.Vector3();
  const corner = (i: number, y: number): [number, number, number] => {
    const a = (i / 6) * Math.PI * 2;
    return [Math.sin(a) * r, y, Math.cos(a) * r];
  };
  const push = (p: [number, number, number], n: [number, number, number], e: number): void => {
    pos.push(...p);
    nor.push(...n);
    edge.push(e);
  };
  const side = (i: number): [number, number, number] => {
    const a = (i / 6) * Math.PI * 2;
    return [Math.sin(a), 0, Math.cos(a)];
  };
  const top = (i: number): [number, number, number] => {
    rim.set(...side(i)).add(new THREE.Vector3(0, 1, 0)).normalize();
    return [rim.x, rim.y, rim.z];
  };
  for (let i = 0; i < 6; i++) {
    const j = i + 1;
    // side quad (outward winding)
    push(corner(i, 0), side(i), 0);
    push(corner(j, 0), side(j), 0);
    push(corner(j, h), top(j), 1);
    push(corner(i, 0), side(i), 0);
    push(corner(j, h), top(j), 1);
    push(corner(i, h), top(i), 1);
  }
  // flat top: a fan of 4 triangles over the hexagon (counter-clockwise seen from above)
  for (const [a, b, c] of [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 4],
    [0, 4, 5],
  ] as const) {
    push(corner(a, h), top(a), 1);
    push(corner(b, h), top(b), 1);
    push(corner(c, h), top(c), 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('edgeSrc', new THREE.Float32BufferAttribute(edge, 1));
  return tag(g, 'lathe');
}

/** Domed rivet along Y (sits on y=0). */
export function rivet(r: number): THREE.BufferGeometry {
  return lathe(
    [
      [r, 0],
      [r * 0.72, r * 0.45],
      [0, r * 0.66],
    ],
    6,
  );
}

/** Gear disc in XY, extruded along Z. */
export function gear(rOuter: number, teeth: number, thickness: number, rHole = 0): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const rIn = rOuter * 0.82;
  const steps = teeth * 4;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const k = i % 4;
    const r = k === 1 || k === 2 ? rOuter : rIn;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  if (rHole > 0) {
    const h = new THREE.Path();
    h.absarc(0, 0, rHole, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  return extrude(s, thickness, thickness * 0.2, 4, 1);
}

/** Chunky tyre around the X axis: rounded profile with tread lugs. Centred. */
export function tyre(radius: number, width: number, lugsIn = 14, lugDepth = radius * 0.06, inner = radius * 0.62): THREE.BufferGeometry {
  const lugs = quality.far ? 0 : quality.low ? Math.round(lugsIn / 2) : lugsIn;
  const hw = width / 2;
  const r0 = radius - (lugs ? lugDepth : 0);
  const prof: P2[] = [];
  const steps = quality.far ? 2 : 4;
  prof.push([inner, -hw * 0.8]);
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI;
    // squashed half-circle shoulder → balloon tyre
    prof.push([r0 - hw * 0.45 + Math.cos(a) * hw * 0.45 + 0.0, Math.sin(a) * hw]);
  }
  prof.push([inner, hw * 0.8]);
  const body = new THREE.LatheGeometry(
    prof.map(([r, y]) => new THREE.Vector2(r, y)),
    quality.far ? 8 : radialSegments(radius, Math.max(18, lugs * 2)),
  );
  const parts: THREE.BufferGeometry[] = [body];
  for (let i = 0; i < lugs; i++) {
    const a = (i / lugs) * Math.PI * 2;
    for (const side of [-1, 1]) {
      // the face toward the axle is buried in the tyre: drop it (BoxGeometry face order +x, −x, …)
      const box = new THREE.BoxGeometry(lugDepth * 1.6, width * 0.4, radius * 0.2);
      const ix = Array.from(box.index!.array);
      box.setIndex([...ix.slice(0, 6), ...ix.slice(12)]);
      const lug = ni(box);
      lug.rotateX(side * 0.45);
      lug.translate(r0 - lugDepth * 0.1, side * width * 0.22, 0);
      lug.rotateY(a + (side > 0 ? 0 : Math.PI / lugs));
      parts.push(lug);
    }
  }
  const g = concat(parts);
  g.rotateZ(Math.PI / 2); // axis Y → X
  return tag(g, 'none');
}

/** Merge non-indexed geometries (position + normal + uv). */
export function concat(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let n = 0;
  const list = geos.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    n += ng.getAttribute('position').count;
    return ng;
  });
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of list) {
    const p = g.getAttribute('position');
    const nn = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      pos[(o + i) * 3] = p.getX(i);
      pos[(o + i) * 3 + 1] = p.getY(i);
      pos[(o + i) * 3 + 2] = p.getZ(i);
      nor[(o + i) * 3] = nn.getX(i);
      nor[(o + i) * 3 + 1] = nn.getY(i);
      nor[(o + i) * 3 + 2] = nn.getZ(i);
      if (u) {
        uv[(o + i) * 2] = u.getX(i);
        uv[(o + i) * 2 + 1] = u.getY(i);
      }
    }
    o += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** A quad facing +Z mapped to one 4×4 stencil-atlas cell. */
export function stencilQuad(cell: number, w: number, h = w): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const cx = cell % 4;
  const cy = Math.floor(cell / 4);
  const m = 0.01;
  const u0 = cx / 4 + m;
  const u1 = (cx + 1) / 4 - m;
  const v1 = 1 - cy / 4 - m;
  const v0 = 1 - (cy + 1) / 4 + m;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) < 0.5 ? u0 : u1, uv.getY(i) < 0.5 ? v0 : v1);
  return tag(g, 'none');
}
