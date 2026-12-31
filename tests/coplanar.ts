// Z-fighting finder for built scenes: triangles of opaque, depth-writing meshes that lie in the
// same plane (within `tol` metres), face the same way and overlap by more than `minArea` m².
// Such a pair flickers as the camera moves (the depth buffer cannot order them). Decals and
// other pieces drawn with a polygon offset, without depth writes, or transparent are skipped:
// they are meant to sit on a surface.

import type * as THREE_NS from 'three';
import { containsPoint } from '../src/shared/maps/solids';

export interface Tri {
  /** Vertices, world space. */
  p: [number, number, number][];
  n: [number, number, number];
  d: number;
  /** Mesh name and material (for reports). */
  src: string;
  /**
   * What the face looks like: its material and vertex colour. Two coplanar faces that look the
   * same (the world materials paint by world position) flicker invisibly.
   */
  look: string;
}

export interface Fight {
  a: Tri;
  b: Tri;
  area: number;
  /** A point in the overlap (centroid of the clipped polygon), world space. */
  at: [number, number, number];
  /** The centroid and the overlap's corners pulled a fifth of the way in to it, world space. */
  samples: [number, number, number][];
}

const sub = (a: number[], b: number[]): [number, number, number] => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const cross = (a: number[], b: number[]): [number, number, number] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

function opaqueDepth(m: THREE_NS.Material): boolean {
  return m.visible && m.depthWrite && m.depthTest && !m.transparent && !m.polygonOffset && m.colorWrite;
}

/** Every triangle of the opaque meshes under `root` (world space; instanced meshes expanded). */
export function collectTriangles(three: typeof THREE_NS, root: THREE_NS.Object3D): Tri[] {
  root.updateMatrixWorld(true);
  const out: Tri[] = [];
  const v = [new three.Vector3(), new three.Vector3(), new three.Vector3()];
  const m4 = new three.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE_NS.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    let hidden = false;
    for (let q: THREE_NS.Object3D | null = o; q; q = q.parent) if (!q.visible) hidden = true;
    if (hidden) return;
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    const tag = g.getAttribute('srcId');
    const col = g.getAttribute('color');
    const names = (g.userData.srcNames ?? (o.userData.srcNames as string[] | undefined)) as string[] | undefined;
    const idx = g.getIndex();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: idx ? idx.count : pos.count, materialIndex: 0 }];
    const inst = (mesh as THREE_NS.InstancedMesh).isInstancedMesh ? (mesh as THREE_NS.InstancedMesh) : null;
    const nInst = inst ? inst.count : 1;
    for (let k = 0; k < nInst; k++) {
      if (inst) {
        inst.getMatrixAt(k, m4);
        m4.premultiply(mesh.matrixWorld);
      } else m4.copy(mesh.matrixWorld);
      for (const grp of groups) {
        const mat = mats[grp.materialIndex ?? 0];
        if (!mat || !opaqueDepth(mat)) continue;
        const end = Math.min(grp.start + grp.count, idx ? idx.count : pos.count);
        for (let i = grp.start; i + 2 < end; i += 3) {
          for (let j = 0; j < 3; j++) v[j]!.fromBufferAttribute(pos, idx ? idx.getX(i + j) : i + j).applyMatrix4(m4);
          const p = v.map((x) => [x.x, x.y, x.z] as [number, number, number]);
          const c = cross(sub(p[1]!, p[0]!), sub(p[2]!, p[0]!));
          const len = Math.hypot(...c);
          if (len < 1e-6) continue;
          const n: [number, number, number] = [c[0] / len, c[1] / len, c[2] / len];
          const id = tag && names ? names[tag.getX(idx ? idx.getX(i) : i)] : undefined;
          let look = mat.uuid;
          if (col) {
            const ci = idx ? idx.getX(i) : i;
            look += `|${Math.round(col.getX(ci) * 20)},${Math.round(col.getY(ci) * 20)},${Math.round(col.getZ(ci) * 20)}`;
          }
          out.push({ p, n, d: dot(n, p[0]!), src: id ?? `${mesh.name || mesh.type}/${mat.name || mat.type}`, look });
        }
      }
    }
  });
  return out;
}

/** Signed area of a 2D polygon. */
function area2(poly: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Sutherland–Hodgman: `subject` clipped by the convex counter-clockwise `clip`. */
function clipPoly(subject: [number, number][], clip: [number, number][]): [number, number][] {
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const inside = (p: [number, number]): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      const ip = inside(p);
      const iq = inside(q);
      if (ip >= 0) out.push(p);
      if ((ip >= 0) !== (iq >= 0)) {
        const t = ip / (ip - iq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  return out;
}

/**
 * Pairs of triangles that z-fight: same facing (normals within ~0.6°), planes closer than `tol`,
 * overlapping by more than `minArea` m².
 */
export function findFights(tris: readonly Tri[], tol = 0.01, minArea = 0.01): Fight[] {
  // bucket by quantised normal and plane offset; neighbours in d are checked too
  const key = (t: Tri, dd: number): string => `${t.n.map((x) => Math.round(x * 100)).join(',')}|${Math.floor(t.d / tol) + dd}`;
  const buckets = new Map<string, number[]>();
  tris.forEach((t, i) => {
    const k = key(t, 0);
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(i);
  });
  const fights: Fight[] = [];
  tris.forEach((t, i) => {
    for (const dd of [-1, 0, 1]) {
      for (const j of buckets.get(key(t, dd)) ?? []) {
        if (j <= i) continue;
        const u = tris[j]!;
        if (dot(t.n, u.n) < 0.99995 || Math.abs(t.d - u.d) > tol) continue;
        // project onto the plane: drop the dominant normal axis
        const ax = Math.abs(t.n[0]) > Math.abs(t.n[1]) ? (Math.abs(t.n[0]) > Math.abs(t.n[2]) ? 0 : 2) : Math.abs(t.n[1]) > Math.abs(t.n[2]) ? 1 : 2;
        const [x, y] = ax === 0 ? [1, 2] : ax === 1 ? [2, 0] : [0, 1];
        const flat = (tr: Tri): [number, number][] => {
          const f = tr.p.map((q) => [q[x]!, q[y]!] as [number, number]);
          return area2(f) < 0 ? f.reverse() : f;
        };
        const fa = flat(t);
        const fb = flat(u);
        // quick reject on 2D bounds
        const bx = (f: [number, number][], c: 0 | 1): [number, number] => [Math.min(...f.map((q) => q[c])), Math.max(...f.map((q) => q[c]))];
        const [a0, a1] = bx(fa, 0);
        const [b0, b1] = bx(fb, 0);
        if (a1 <= b0 || b1 <= a0) continue;
        const [c0, c1] = bx(fa, 1);
        const [e0, e1] = bx(fb, 1);
        if (c1 <= e0 || e1 <= c0) continue;
        const poly = clipPoly(fa, fb);
        if (poly.length < 3) continue;
        // area in the projection, back to the plane's area
        const ar = Math.abs(area2(poly)) / Math.abs(t.n[ax]!);
        if (ar <= minArea) continue;
        const cx = poly.reduce((s, q) => s + q[0], 0) / poly.length;
        const cy = poly.reduce((s, q) => s + q[1], 0) / poly.length;
        const lift = (px: number, py: number): [number, number, number] => {
          const w: [number, number, number] = [0, 0, 0];
          w[x] = px;
          w[y] = py;
          // the dropped axis from the plane equation
          w[ax] = (t.d - t.n[x]! * px - t.n[y]! * py) / t.n[ax]!;
          return w;
        };
        const at = lift(cx, cy);
        const samples = [at, ...poly.map((q) => lift(q[0] + (cx - q[0]) * 0.2, q[1] + (cy - q[1]) * 0.2))];
        fights.push({ a: t, b: u, area: ar, at, samples });
      }
    }
  });
  return fights;
}

// ------------------------------------------------------------------ a whole battle map

/** One map's static world as drawn (MapView + dressing), built in node (tests/canvasStub.ts). */
export interface SceneFights {
  /** Visible fights between faces that look different, inside the arena (1.5 m margin). */
  fights: Fight[];
  /** Their total overlap, m². */
  area: number;
  /** Total by source pair (the code that built each face: `file:line` of its Batch.add caller). */
  bySource: [string, number][];
}

type V = [number, number, number];

/**
 * Builds a map's MapView and dressing and finds the visible z-fights in it. Each face is tagged
 * with the line of code that added it to a Batch (for the report); a fight counts as hidden when
 * a point just in front of all of its overlap lies inside a map piece or a box-shaped piece of
 * dressing, or when it is an underside resting on the ground.
 */
export async function sceneFights(three: typeof THREE_NS, mapId: string): Promise<SceneFights> {
  const root = '../src/client/render/world/';
  const load = async <T>(p: string): Promise<T> => (await import(/* @vite-ignore */ root + p)) as T;
  const { getMap } = (await import(/* @vite-ignore */ '../src/shared/maps')) as { getMap(id: string): import('../src/shared/maps/types').MapDef };
  type Piece = { prim: import('../src/shared/maps/types').MapPrimitive; cx: number; cz: number; hx: number; hz: number; yaw: number; bottom: number; top: number };
  const { analyzeMap, pieceOf, insidePiece } = await load<{
    analyzeMap(m: unknown): { floorY: number; liquids: { piece: { prim: unknown } }[] };
    pieceOf(p: unknown): Piece;
    insidePiece(pc: Piece, x: number, z: number, m?: number): boolean;
  }>('analysis');
  const { MapView } = await load<{ MapView: new (a: unknown, l: unknown) => { root: THREE_NS.Object3D } }>('MapView');
  const { buildDressing } = await load<{ buildDressing(a: unknown, l: unknown, d: number): { root: THREE_NS.Object3D } }>('dressing');
  const { LightBudget } = await load<{ LightBudget: new () => unknown }>('lights');
  const shapes = await load<{ Batch: { prototype: { add(m: unknown, g: THREE_NS.BufferGeometry): void } } }>('shapes');

  // tag every geometry added to a Batch with its caller, and note the box-shaped ones as occluders
  const names: string[] = [];
  const ids = new Map<string, number>();
  const occluders: number[][] = [];
  const proto = shapes.Batch.prototype as { add(m: unknown, g: THREE_NS.BufferGeometry): void; groups?: Map<unknown, THREE_NS.BufferGeometry[]> };
  const add = proto.add;
  proto.add = function (this: { groups: Map<unknown, THREE_NS.BufferGeometry[]> }, m: unknown, g: THREE_NS.BufferGeometry): void {
    const before = new Map([...this.groups].map(([k, l]) => [k, l.length]));
    add.call(this, m, g);
    const caller = (new Error().stack ?? '').split('\n').slice(2).find((l) => !/shapes\.ts|node_modules|coplanar/.test(l)) ?? '?';
    const name = caller.replace(/^\s*at\s+/, '').replace(/\(?\/.*\/src\/client\/render\/world\//, '').replace(/\)$/, '');
    let id = ids.get(name);
    if (id === undefined) ids.set(name, (id = names.push(name) - 1));
    for (const [k, l] of this.groups) {
      if (l.length <= (before.get(k) ?? 0)) continue;
      const gg = l[l.length - 1]!;
      const n = gg.getAttribute('position').count;
      gg.setAttribute('srcId', new three.BufferAttribute(new Float32Array(n).fill(id), 1));
    }
    const pa = g.getAttribute('position');
    if (pa && pa.count <= 400) {
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      const corner = (c: number): V => [c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z];
      // a filled box: every vertex near its bounds' faces, a vertex near each of its eight corners
      let boxy = Math.min(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) > 0.02;
      for (let i = 0; i < pa.count && boxy; i++) {
        const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
        if (Math.min(x - bb.min.x, bb.max.x - x, y - bb.min.y, bb.max.y - y, z - bb.min.z, bb.max.z - z) > 0.06) boxy = false;
      }
      for (let c = 0; c < 8 && boxy; c++) {
        const q = corner(c);
        let near = false;
        for (let i = 0; i < pa.count && !near; i++) near = Math.hypot(pa.getX(i) - q[0], pa.getY(i) - q[1], pa.getZ(i) - q[2]) < 0.12;
        boxy = near;
      }
      if (boxy) occluders.push([bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z]);
    }
  };
  let scene: THREE_NS.Group;
  const map = getMap(mapId);
  const a = analyzeMap(map);
  try {
    const lights = new LightBudget();
    scene = new three.Group();
    scene.add(new MapView(a, lights).root, buildDressing(a, lights, 1).root);
  } finally {
    proto.add = add;
  }
  scene.traverse((o) => {
    o.userData.srcNames = names;
  });

  const pieces = map.primitives.filter((p) => !a.liquids.some((l) => l.piece.prim === p)).map(pieceOf);
  const inPiece = (q: V): boolean =>
    pieces.some((pc) => {
      if (q[1] < pc.bottom || q[1] > pc.top || !insidePiece(pc, q[0], q[2])) return false;
      if (pc.prim.kind === 'convex') return containsPoint(pc.prim, q);
      if (pc.prim.kind !== 'ramp') return true;
      const lz = -(q[0] - pc.cx) * Math.sin(pc.yaw) + (q[2] - pc.cz) * Math.cos(pc.yaw);
      return q[1] <= pc.bottom + ((pc.top - pc.bottom) * (lz + pc.hz)) / (2 * pc.hz);
    });
  const inOccluder = (q: V): boolean => occluders.some((b) => q[0] > b[0]! + 0.001 && q[0] < b[3]! - 0.001 && q[1] > b[1]! + 0.001 && q[1] < b[4]! - 0.001 && q[2] > b[2]! + 0.001 && q[2] < b[5]! - 0.001);
  const lowY = Math.min(...map.primitives.map((p) => p.pos[1] - p.size[1] / 2));
  const visible = (f: Fight): boolean => {
    if (f.a.n[1] < -0.9 && f.at[1] < lowY + 0.05) return false;
    return f.samples.some((q) => {
      const out: V = [q[0] + f.a.n[0] * 0.03, q[1] + f.a.n[1] * 0.03, q[2] + f.a.n[2] * 0.03];
      return !inPiece(out) && !inOccluder(out);
    });
  };
  const b = map.bounds;
  const inArena = (f: Fight): boolean => f.at[0] >= b.minX - 1.5 && f.at[0] <= b.maxX + 1.5 && f.at[2] >= b.minZ - 1.5 && f.at[2] <= b.maxZ + 1.5;
  const fights = findFights(collectTriangles(three, scene)).filter((f) => f.a.look !== f.b.look && inArena(f) && visible(f));
  const by = new Map<string, number>();
  for (const f of fights) {
    const k = [f.a.src, f.b.src].sort().join(' <> ');
    by.set(k, (by.get(k) ?? 0) + f.area);
  }
  return { fights, area: fights.reduce((s, f) => s + f.area, 0), bySource: [...by].sort((p, q) => q[1] - p[1]) };
}
