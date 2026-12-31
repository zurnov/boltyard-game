// Flush pieces in a built asset. A robot part, device or prop is put together from many small
// pieces; where two pieces have a face in one plane, facing the same way and overlapping, and they
// look different (a dark panel flush with the painted shell it sits on, a tinted slat flush with a
// crate's rim), the depth buffer cannot order them and the overlap flickers as the camera moves
// (z-fighting). separateFlush finds such pairs and draws the smaller piece of each a hair larger
// (grown by `step` on every side about its own centre), so its faces sit just proud of the larger
// piece. Several pieces in one plane end on separate planes (a pass per level, up to 4).
// Nothing is added: same vertex count, same draw calls. The kits run it once when an asset is
// built (parts/kit.ts for parts, devices and objectives, world/props.ts for props).

import * as THREE from 'three';

export interface FlushPiece {
  /** Triangle vertex positions (x, y, z per vertex, three vertices per triangle), asset space. */
  pos: Float32Array;
  /** What the piece looks like (material, colour): pieces that look the same flicker invisibly. */
  look: string;
}

/** All triangles of a set of pieces, as flat arrays (index t: triangle t). */
interface Tris {
  count: number;
  piece: Int32Array;
  /** Unit normal (3 per triangle) and plane offset. */
  n: Float64Array;
  d: Float64Array;
  /** Index of the first vertex coordinate in its piece's positions. */
  at: Int32Array;
  /** Dominant normal axis (the projection drops it) and the projected bounds (lo u, lo v, hi u, hi v). */
  ax: Uint8Array;
  box: Float64Array;
}

const QN = 64;

function triangles(pieces: readonly FlushPiece[]): Tris {
  let total = 0;
  for (const pc of pieces) total += Math.floor(pc.pos.length / 9);
  const T: Tris = { count: 0, piece: new Int32Array(total), n: new Float64Array(total * 3), d: new Float64Array(total), at: new Int32Array(total), ax: new Uint8Array(total), box: new Float64Array(total * 4) };
  let c = 0;
  pieces.forEach((pc, piece) => {
    const p = pc.pos;
    for (let at = 0; at + 8 < p.length; at += 9) {
      const ux = p[at + 3]! - p[at]!, uy = p[at + 4]! - p[at + 1]!, uz = p[at + 5]! - p[at + 2]!;
      const vx = p[at + 6]! - p[at]!, vy = p[at + 7]! - p[at + 1]!, vz = p[at + 8]! - p[at + 2]!;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-10) continue;
      nx /= len;
      ny /= len;
      nz /= len;
      const ax = Math.abs(nx) > Math.abs(ny) ? (Math.abs(nx) > Math.abs(nz) ? 0 : 2) : Math.abs(ny) > Math.abs(nz) ? 1 : 2;
      const i = ax === 0 ? 1 : ax === 1 ? 2 : 0;
      const j = ax === 0 ? 2 : ax === 1 ? 0 : 1;
      const a0 = p[at + i]!, a1 = p[at + 3 + i]!, a2 = p[at + 6 + i]!;
      const b0 = p[at + j]!, b1 = p[at + 3 + j]!, b2 = p[at + 6 + j]!;
      T.piece[c] = piece;
      T.n[c * 3] = nx;
      T.n[c * 3 + 1] = ny;
      T.n[c * 3 + 2] = nz;
      T.d[c] = nx * p[at]! + ny * p[at + 1]! + nz * p[at + 2]!;
      T.at[c] = at;
      T.ax[c] = ax;
      T.box[c * 4] = Math.min(a0, a1, a2);
      T.box[c * 4 + 1] = Math.min(b0, b1, b2);
      T.box[c * 4 + 2] = Math.max(a0, a1, a2);
      T.box[c * 4 + 3] = Math.max(b0, b1, b2);
      c++;
    }
  });
  T.count = c;
  return T;
}

const area2 = (f: [number, number][]): number => {
  let s = 0;
  for (let i = 0; i < f.length; i++) {
    const a = f[i]!;
    const b = f[(i + 1) % f.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
};

/** Sutherland–Hodgman: polygon `subj` clipped by the convex counter-clockwise polygon `clip`. */
function clipPoly(subj: [number, number][], clip: [number, number][]): [number, number][] {
  let out = subj;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const side = (q: [number, number]): number => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
    const inp = out;
    out = [];
    for (let k = 0; k < inp.length; k++) {
      const p = inp[k]!;
      const q = inp[(k + 1) % inp.length]!;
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

/** Triangle t projected on the plane of the axes other than `ax`, counter-clockwise. */
function flat(pc: FlushPiece, at: number, ax: number): [number, number][] {
  const i = ax === 0 ? 1 : ax === 1 ? 2 : 0;
  const j = ax === 0 ? 2 : ax === 1 ? 0 : 1;
  const p = pc.pos;
  const f: [number, number][] = [
    [p[at + i]!, p[at + j]!],
    [p[at + 3 + i]!, p[at + 3 + j]!],
    [p[at + 6 + i]!, p[at + 6 + j]!],
  ];
  return area2(f) < 0 ? f.reverse() : f;
}

interface Pair {
  a: number;
  b: number;
  area: number;
  /** The shared face's normal and plane offset (the largest overlap's). */
  n: [number, number, number];
  d: number;
  /** Every shared face direction: normal, plane offset (one per direction). */
  faces: { n: [number, number, number]; d: number }[];
}

function pairs(pieces: readonly FlushPiece[], tol: number, minArea: number): Pair[] {
  const T = triangles(pieces);
  const { n, d, box, ax, at, piece } = T;
  // bucket by quantised normal and plane offset (a number: 129 normal steps per axis, offsets to ±8 km)
  const keyOf = (t: number): number =>
    ((Math.round(n[t * 3]! * QN) + QN) * 129 + (Math.round(n[t * 3 + 1]! * QN) + QN)) * 129 * 2e7 + (Math.round(n[t * 3 + 2]! * QN) + QN) * 2e7 + (Math.floor(d[t]! / tol) + 1e7);
  const buckets = new Map<number, number[]>();
  for (let t = 0; t < T.count; t++) {
    const k = keyOf(t);
    const b = buckets.get(k);
    if (b) b.push(t);
    else buckets.set(k, [t]);
  }
  const found = new Map<number, Pair & { best: number }>();
  const np = pieces.length;
  const test = (t: number, u: number): void => {
    const pt = piece[t]!;
    const pu = piece[u]!;
    if (pt === pu || pieces[pu]!.look === pieces[pt]!.look) return;
    if (n[t * 3]! * n[u * 3]! + n[t * 3 + 1]! * n[u * 3 + 1]! + n[t * 3 + 2]! * n[u * 3 + 2]! < 0.99995 || Math.abs(d[t]! - d[u]!) > tol) return;
    if (ax[u] === ax[t] && (box[t * 4 + 2]! <= box[u * 4]! || box[u * 4 + 2]! <= box[t * 4]! || box[t * 4 + 3]! <= box[u * 4 + 1]! || box[u * 4 + 3]! <= box[t * 4 + 1]!)) return;
    // overlap in the projection along the dominant axis; on a 45° face the two triangles' dominant
    // axes can differ, and faces a fraction of a millimetre apart overlap differently along each:
    // the larger counts
    let ar = 0;
    for (const a of ax[u] === ax[t] ? [ax[t]!] : [ax[t]!, ax[u]!]) {
      const poly = clipPoly(flat(pieces[pt]!, at[t]!, a), flat(pieces[pu]!, at[u]!, a));
      if (poly.length >= 3) ar = Math.max(ar, Math.abs(area2(poly)) / 2 / Math.abs(n[t * 3 + a]!));
    }
    if (ar <= 1e-9) return;
    const tn: [number, number, number] = [n[t * 3]!, n[t * 3 + 1]!, n[t * 3 + 2]!];
    const lo = Math.min(pt, pu);
    const hi = Math.max(pt, pu);
    const k = lo * np + hi;
    const e = found.get(k);
    if (!e) found.set(k, { a: lo, b: hi, area: ar, n: tn, d: d[t]!, best: ar, faces: [{ n: tn, d: d[t]! }] });
    else {
      e.area += ar;
      if (ar > e.best) {
        e.best = ar;
        e.n = tn;
        e.d = d[t]!;
      }
      if (!e.faces.some((f) => f.n[0] * tn[0] + f.n[1] * tn[1] + f.n[2] * tn[2] > 0.999)) e.faces.push({ n: tn, d: d[t]! });
    }
  };
  /** Whether a bucket holds triangles of more than one piece. */
  const mixed = (b: number[]): boolean => {
    for (let q = 1; q < b.length; q++) if (piece[b[q]!] !== piece[b[0]!]) return true;
    return false;
  };
  for (const [k, b] of buckets) {
    // within the bucket, and against the next plane-offset bucket (each neighbouring pair once)
    if (mixed(b)) for (let x = 0; x < b.length; x++) for (let y = x + 1; y < b.length; y++) test(b[x]!, b[y]!);
    const nb = buckets.get(k + 1);
    if (nb) for (const t of b) for (const u of nb) if (piece[t] !== piece[u]) test(t, u);
  }
  return [...found.values()].filter((p) => p.area > minArea).map(({ a, b, area, n: fn, d: fd, faces }) => ({ a, b, area, n: fn, d: fd, faces }));
}

/** Pairs of pieces with flush, overlapping, same-facing faces that look different (overlap in m²). */
export function flushPairs(pieces: readonly FlushPiece[], tol = 0.0008, minArea = 2e-5): { a: number; b: number; area: number }[] {
  return pairs(pieces, tol, minArea).map(({ a, b, area }) => ({ a, b, area }));
}

function surface(pc: FlushPiece): number {
  const p = pc.pos;
  let s = 0;
  for (let at = 0; at + 8 < p.length; at += 9) {
    const ux = p[at + 3]! - p[at]!, uy = p[at + 4]! - p[at + 1]!, uz = p[at + 5]! - p[at + 2]!;
    const vx = p[at + 6]! - p[at]!, vy = p[at + 7]! - p[at + 1]!, vz = p[at + 8]! - p[at + 2]!;
    s += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return s;
}

/** Grow a piece by `step` on every side about its bounding-box centre; flat along an axis, it moves along `n`. */
function grow(pc: FlushPiece, step: number, n: [number, number, number]): void {
  const p = pc.pos;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    lo[k] = Math.min(lo[k]!, p[i]!);
    hi[k] = Math.max(hi[k]!, p[i]!);
  }
  for (let k = 0; k < 3; k++) {
    const c = (lo[k]! + hi[k]!) / 2;
    const h = (hi[k]! - lo[k]!) / 2;
    if (h > 1e-5) {
      const s = (h + step) / h;
      for (let i = k; i < p.length; i += 3) p[i] = c + (p[i]! - c) * s;
    } else {
      const m = Math.abs(n[k]) > 0.01 ? Math.sign(n[k]) * step : 0;
      for (let i = k; i < p.length; i += 3) p[i] = p[i]! + m;
    }
  }
}

/**
 * Separate flush pieces in place: the smaller piece (by surface) of each flush pair is grown by
 * `step`; repeated while pairs remain (at most 4 passes). Returns how many pieces were grown.
 */
export function separateFlush(pieces: readonly FlushPiece[], step: number, tol = 0.0008): number {
  const area = pieces.map(surface);
  const grown = new Set<number>();
  for (let pass = 0; pass < 4; pass++) {
    const found = pairs(pieces, tol, 2e-5);
    if (!found.length) break;
    const dir = new Map<number, [number, number, number]>();
    for (const f of found) {
      const s = area[f.a]! <= area[f.b]! ? f.a : f.b;
      if (!dir.has(s)) dir.set(s, f.n);
    }
    for (const [i, n] of dir) {
      grow(pieces[i]!, step, n);
      grown.add(i);
    }
  }
  return grown.size;
}

/** A mesh's triangle vertex positions in the space `toRoot` maps world space to (one per index). */
function meshPositions(m: THREE.Mesh, toRoot: THREE.Matrix4): Float32Array {
  const g = m.geometry;
  const pa = g.getAttribute('position');
  const mw = new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld);
  const idx = g.index;
  const count = idx ? idx.count : pa.count;
  const pos = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(pa, idx ? idx.getX(i) : i).applyMatrix4(mw);
    pos[i * 3] = v.x;
    pos[i * 3 + 1] = v.y;
    pos[i * 3 + 2] = v.z;
  }
  return pos;
}

/**
 * The same for a group of meshes (a prop): every opaque mesh under `root` is a piece, its look the
 * material and its first vertex colour. Geometry of grown meshes is replaced by a grown copy in the
 * mesh's own space (shared geometry is never changed in place).
 */
export function separateFlushMeshes(root: THREE.Object3D, step: number): number {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const meshes: THREE.Mesh[] = [];
  const pieces: FlushPiece[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || (m.material as THREE.Material).transparent) return;
    const g = m.geometry;
    if (!g.getAttribute('position')) return;
    const pos = meshPositions(m, toRoot);
    const col = g.getAttribute('color');
    const look = `${(m.material as THREE.Material).uuid}|${col ? [col.getX(0), col.getY(0), col.getZ(0)].map((c) => Math.round(c * 20)).join(',') : ''}`;
    meshes.push(m);
    pieces.push({ pos, look });
  });
  const before = pieces.map((p) => p.pos.slice());
  const n = separateFlush(pieces, step);
  if (!n) return 0;
  pieces.forEach((pc, k) => {
    if (pc.pos.every((x, i) => x === before[k]![i])) return;
    const m = meshes[k]!;
    const g = m.geometry.clone();
    const pa = g.getAttribute('position') as THREE.BufferAttribute;
    const back = new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld).invert();
    const idx = g.index;
    const count = idx ? idx.count : pa.count;
    for (let i = 0; i < count; i++) {
      v.set(pc.pos[i * 3]!, pc.pos[i * 3 + 1]!, pc.pos[i * 3 + 2]!).applyMatrix4(back);
      pa.setXYZ(idx ? idx.getX(i) : i, v.x, v.y, v.z);
    }
    pa.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
    m.geometry = g;
  });
  return n;
}

/** An attached part of an assembly (a robot's head on its shell): its drawn mesh and the node it hangs from. */
export interface AttachedPart {
  mesh: THREE.Mesh;
  node: THREE.Object3D;
}

/** How a part of an assembly is moved off its neighbours: a shift (its node's parent space) and a scale. */
export interface PartMove {
  move: THREE.Vector3;
  scale: number;
}

/**
 * Flush faces between the parts of an assembly (a head's collar level with the shell's top, a gun
 * mount in the plane of the shell's side): each part is separated on its own when its kit builds,
 * not against the part it is attached to. For each such pair the part hanging off the other (else
 * the later one) is moved `step` along the shared face's normal, so its face sits just proud. Where
 * its flush faces face different ways (a hub coaxial with the socket ring around it, the same
 * radius: every facet flush with one of the ring's) it is instead scaled about its node by a hair,
 * so the nearest flush face moves `step` out. Returns each part's move, to replay on another build
 * of the same assembly (applyMoves).
 */
export function separateAttached(root: THREE.Object3D, parts: readonly AttachedPart[], step: number, tol = 0.0008): PartMove[] {
  const moves: PartMove[] = parts.map(() => ({ move: new THREE.Vector3(), scale: 1 }));
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  // only triangles inside another part's bounds can be flush with it: the rest are left out
  const all = parts.map((p) => meshPositions(p.mesh, toRoot));
  const boxes = all.map(bounds);
  const pieces: FlushPiece[] = all.map((pos, i) => ({ pos: near(pos, boxes.filter((_, j) => j !== i)), look: String(i) }));
  const rootRot = new THREE.Matrix3().setFromMatrix4(root.matrixWorld);
  /** Apply f to the positions of part i and of the parts hanging off it. */
  const follow = (i: number, f: (p: Float32Array, k: number) => void): void =>
    parts.forEach((q, j) => {
      if (j !== i && !under(q.node, parts[i]!.node)) return;
      const p = pieces[j]!.pos;
      for (let k = 0; k < p.length; k += 3) f(p, k);
    });
  for (let pass = 0; pass < 3; pass++) {
    const found = pairs(pieces, tol, 2e-5);
    if (!found.length) break;
    const faces = new Map<number, Pair['faces']>();
    for (const f of found) {
      // the part hanging off the other moves (moving the other would carry it along); else the later one
      const mover = under(parts[f.a]!.node, parts[f.b]!.node) ? f.a : f.b;
      const l = faces.get(mover);
      if (l) l.push(...f.faces);
      else faces.set(mover, [...f.faces]);
    }
    // the first move is `step`, later ones 2 × step: a part ends an odd number of steps off, never
    // on a plane the kit pass drew a piece out to (an even number: kits use 2 × step, see robotModel)
    const by = (pass ? 2 : 1) * step;
    for (const [i, fs] of faces) {
      const ns = fs.map((f) => new THREE.Vector3(...f.n));
      const oneWay = ns.every((n) => n.dot(ns[0]!) > 0.5);
      if (oneWay) {
        const d = ns.reduce((s, n) => s.add(n), new THREE.Vector3()).normalize();
        const rootMove = d.multiplyScalar(by);
        follow(i, (p, k) => {
          p[k] += rootMove.x;
          p[k + 1] += rootMove.y;
          p[k + 2] += rootMove.z;
        });
        // root space -> the node's parent space
        const parent = parts[i]!.node.parent;
        const local = rootMove.clone().applyMatrix3(rootRot);
        if (parent) local.applyMatrix3(new THREE.Matrix3().setFromMatrix4(parent.matrixWorld).invert());
        moves[i]!.move.add(local);
      } else {
        // the node's origin, root space (a socket: the hub's axis)
        const o = new THREE.Vector3().setFromMatrixPosition(parts[i]!.node.matrixWorld).applyMatrix4(toRoot);
        let r = Infinity;
        for (const f of fs) {
          const dist = f.n[0] * o.x + f.n[1] * o.y + f.n[2] * o.z - f.d;
          if (Math.abs(dist) > 0.01) r = Math.min(r, Math.abs(dist));
        }
        if (!Number.isFinite(r)) continue;
        const s = Math.min(1.05, 1 + by / r);
            follow(i, (p, k) => {
          p[k] = o.x + (p[k]! - o.x) * s;
          p[k + 1] = o.y + (p[k + 1]! - o.y) * s;
          p[k + 2] = o.z + (p[k + 2]! - o.z) * s;
        });
        moves[i]!.scale *= s;
      }
    }
  }
  applyMoves(parts.map((p) => p.node), moves);
  return moves;
}

/** Bounds of a set of positions, grown 1 cm (parts move a few millimetres while separated). */
function bounds(p: Float32Array): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      b[k] = Math.min(b[k]!, p[i + k]!);
      b[k + 3] = Math.max(b[k + 3]!, p[i + k]!);
    }
  for (let k = 0; k < 3; k++) {
    b[k] -= 0.01;
    b[k + 3] += 0.01;
  }
  return b;
}

/** The triangles of `p` that touch at least one of the boxes. */
function near(p: Float32Array, boxes: number[][]): Float32Array {
  const out = new Float32Array(p.length);
  let o = 0;
  for (let t = 0; t + 8 < p.length; t += 9) {
    const x0 = Math.min(p[t]!, p[t + 3]!, p[t + 6]!), x1 = Math.max(p[t]!, p[t + 3]!, p[t + 6]!);
    const y0 = Math.min(p[t + 1]!, p[t + 4]!, p[t + 7]!), y1 = Math.max(p[t + 1]!, p[t + 4]!, p[t + 7]!);
    const z0 = Math.min(p[t + 2]!, p[t + 5]!, p[t + 8]!), z1 = Math.max(p[t + 2]!, p[t + 5]!, p[t + 8]!);
    for (const b of boxes) {
      if (x1 < b[0]! || x0 > b[3]! || y1 < b[1]! || y0 > b[4]! || z1 < b[2]! || z0 > b[5]!) continue;
      for (let k = 0; k < 9; k++) out[o + k] = p[t + k]!;
      o += 9;
      break;
    }
  }
  return out.slice(0, o);
}

/** Whether `node` hangs (at any depth) under `parent`. */
function under(node: THREE.Object3D, parent: THREE.Object3D): boolean {
  for (let o = node.parent; o; o = o.parent) if (o === parent) return true;
  return false;
}

/** Move and scale each node as separateAttached worked out. */
export function applyMoves(nodes: readonly THREE.Object3D[], moves: readonly PartMove[]): void {
  nodes.forEach((n, i) => {
    const m = moves[i];
    if (!m) return;
    n.position.add(m.move);
    if (m.scale !== 1) n.scale.multiplyScalar(m.scale);
  });
}
