// Geometry kit for world art. Every geometry produced here is non-indexed and carries
//   position, normal, uv, color (vertex colour: edge-wear highlight / baked AO) and
//   aLift (height above the piece's own base, for contact shading in the world shader),
// so anything can be merged with anything into one draw call per material (Batch).

import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { offsetOutline, outlineMinWidth } from '../../../shared/maps/solids';
import { rampVertices, type MapPrimitive } from '../../../shared/maps/types';
import { cutTwin, farTwin, tintTwin } from './materials';

export type V3 = [number, number, number];

/** Make sure a geometry has the full attribute set; bakes edge highlight from flat normals. */
export function finish(g: THREE.BufferGeometry, opts: { edgeBoost?: number; bottomDark?: number; tint?: THREE.Color; lift?: boolean } = {}): THREE.BufferGeometry {
  let geo = g.index ? g.toNonIndexed() : g;
  if (geo !== g) g.dispose();
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const n = pos.count;
  if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  // keep only the attributes every batch shares
  for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv', 'color', 'aLift'].includes(name)) geo.deleteAttribute(name);
  geo.morphAttributes = {};
  if (!geo.getAttribute('color')) {
    const edge = opts.edgeBoost ?? 0.22;
    const bottom = opts.bottomDark ?? 0.35;
    const tint = opts.tint ?? new THREE.Color(1, 1, 1);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const nx = Math.abs(nor.getX(i));
      const ny = nor.getY(i);
      const nz = Math.abs(nor.getZ(i));
      const axis = Math.max(nx, Math.abs(ny), nz);
      let k = 1 + (axis < 0.97 ? edge : 0);
      if (ny < -0.6) k *= 1 - bottom;
      col[i * 3] = k * tint.r;
      col[i * 3 + 1] = k * tint.g;
      col[i * 3 + 2] = k * tint.b;
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }
  if (!geo.getAttribute('aLift')) {
    geo.computeBoundingBox();
    const minY = geo.boundingBox!.min.y;
    const lift = new Float32Array(n);
    for (let i = 0; i < n; i++) lift[i] = opts.lift === false ? 10 : pos.getY(i) - minY;
    geo.setAttribute('aLift', new THREE.Float32BufferAttribute(lift, 1));
  }
  return geo;
}

/** Translate + yaw (degrees) + optional extra rotation, in place. */
export function place(g: THREE.BufferGeometry, pos: V3, rotYDeg = 0, rot?: THREE.Euler): THREE.BufferGeometry {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (rotYDeg * Math.PI) / 180);
  if (rot) q.multiply(new THREE.Quaternion().setFromEuler(rot));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

const chamferCache = new Map<string, THREE.BufferGeometry>();

/** Box with chamfered edges (a convex hull of 24 inset corner points), centred at origin. */
export function chamferBox(w: number, h: number, d: number, bevel = 0.08, opts?: Parameters<typeof finish>[1]): THREE.BufferGeometry {
  const b = Math.max(0, Math.min(bevel, w * 0.3, h * 0.3, d * 0.3));
  const key = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}|${b.toFixed(3)}|${JSON.stringify(opts ?? {})}`;
  const hit = chamferCache.get(key);
  if (hit) return hit.clone();
  let g: THREE.BufferGeometry;
  if (b < 0.005) g = new THREE.BoxGeometry(w, h, d);
  else {
    const x = w / 2;
    const y = h / 2;
    const z = d / 2;
    const pts: THREE.Vector3[] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          pts.push(new THREE.Vector3(sx * (x - b), sy * (y - b), sz * z));
          pts.push(new THREE.Vector3(sx * (x - b), sy * y, sz * (z - b)));
          pts.push(new THREE.Vector3(sx * x, sy * (y - b), sz * (z - b)));
        }
    g = new ConvexGeometry(pts);
  }
  const out = finish(g, opts);
  chamferCache.set(key, out);
  return out.clone();
}

/**
 * A prism map piece (issue #93) centred at origin: the convex outline (local x/z) extruded over
 * `h`, its top and bottom rims chamfered by `bevel` (the outline drawn in by the bevel at the caps,
 * full size between them), so it sits inside its collider like chamferBox does. A hull of 4n points:
 * 8n - 4 triangles (a five-sided rock: 36, a chamfered box: 44).
 */
export function chamferPrism(outline: readonly [number, number][], h: number, bevel = 0.08, opts?: Parameters<typeof finish>[1]): THREE.BufferGeometry {
  const y = h / 2;
  const b = Math.max(0, Math.min(bevel, h * 0.3, outlineMinWidth(outline) * 0.3));
  const pts: THREE.Vector3[] = [];
  if (b < 0.005) for (const [x, z] of outline) pts.push(new THREE.Vector3(x, -y, z), new THREE.Vector3(x, y, z));
  else {
    for (const [x, z] of outline) pts.push(new THREE.Vector3(x, -y + b, z), new THREE.Vector3(x, y - b, z));
    for (const [x, z] of offsetOutline(outline, -b)) pts.push(new THREE.Vector3(x, -y, z), new THREE.Vector3(x, y, z));
  }
  return finish(new ConvexGeometry(pts), opts);
}

/**
 * A band wrapped round a box or prism map piece, centred at origin in the piece's own frame (place
 * it at the piece's x/z with its rotY): the footprint grown by `extra` in all (half each side),
 * `h` tall. Trims (cornices, caps, straps, snow lids) use it so a prism gets the same ones as a box.
 */
export function wrapPiece(p: Pick<MapPrimitive, 'kind' | 'size' | 'outline'>, extra: number, h: number, bevel: number): THREE.BufferGeometry {
  if (p.kind === 'prism' && p.outline) return chamferPrism(offsetOutline(p.outline, extra / 2), h, bevel);
  return chamferBox(p.size[0] + extra, h, p.size[2] + extra, bevel);
}

/** A convex map piece (issue #93): the hull of its local points, flat-shaded, no bevel. */
export function convexHullGeometry(points: readonly V3[], opts?: Parameters<typeof finish>[1]): THREE.BufferGeometry {
  return finish(new ConvexGeometry(points.map((p) => new THREE.Vector3(...p))), opts);
}

/** Cylinder (axis Y) with chamfered rims, via a lathe profile. */
export function chamferCylinder(radius: number, height: number, bevel = 0.06, segments = 20, opts?: Parameters<typeof finish>[1]): THREE.BufferGeometry {
  const b = Math.max(0.001, Math.min(bevel, radius * 0.4, height * 0.3));
  const h = height / 2;
  const prof = [
    new THREE.Vector2(0, -h),
    new THREE.Vector2(radius - b, -h),
    new THREE.Vector2(radius, -h + b),
    new THREE.Vector2(radius, h - b),
    new THREE.Vector2(radius - b, h),
    new THREE.Vector2(0, h),
  ];
  const g = new THREE.LatheGeometry(prof, segments);
  const ng = g.toNonIndexed();
  g.dispose();
  ng.computeVertexNormals();
  return finish(ng, opts);
}

/** Plain cylinder/tube (pipes, rails); axis Y. */
export function cylinder(rTop: number, rBottom: number, height: number, segments = 10, open = false, opts?: Parameters<typeof finish>[1]): THREE.BufferGeometry {
  return finish(new THREE.CylinderGeometry(rTop, rBottom, height, segments, 1, open), { edgeBoost: 0, ...opts });
}

/** A pipe between two points (cylinder aligned with a→b). */
export function pipe(a: V3, b: V3, r: number, segments = 10): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(r, r, len, segments, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return finish(g, { edgeBoost: 0, lift: false });
}

/** Tube along a curve (cables, bent pipes). */
export function tube(points: V3[], r: number, segments = 24, radial = 6): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return finish(new THREE.TubeGeometry(curve, segments, r, radial, false), { edgeBoost: 0, lift: false });
}

/** Sagging cable between two points. */
export function cable(a: V3, b: V3, sag: number, r = 0.035): THREE.BufferGeometry {
  const pts: V3[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * sag, a[2] + (b[2] - a[2]) * t]);
  }
  return tube(pts, r, 16, 5);
}

/** Wedge ramp (same vertices as the sim collider) with outward-facing flat triangles. */
export function rampGeometry(size: V3): THREE.BufferGeometry {
  const v = rampVertices(size).map((p) => new THREE.Vector3(...p));
  const tris = [
    [0, 2, 1], [1, 2, 3],
    [2, 4, 3], [3, 4, 5],
    [0, 1, 4], [1, 5, 4],
    [0, 4, 2],
    [1, 3, 5],
  ];
  const centroid = v.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / v.length);
  const pos: number[] = [];
  for (const t of tris) {
    const [a, b, c] = t.map((i) => v[i]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const mid = new THREE.Vector3().add(a).add(b).add(c).multiplyScalar(1 / 3).sub(centroid);
    const order = nrm.dot(mid) >= 0 ? [a, b, c] : [a, c, b];
    for (const p of order) pos.push(p.x, p.y, p.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return finish(g, { edgeBoost: 0 });
}

/** Upright prism over a convex footprint (x, z points in order) from `bottom` to `top`, in world space, flat-shaded. */
export function prism(poly: readonly [number, number][], bottom: number, top: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
  const cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  /** A triangle, wound so its normal points along `want` (x, y, z). */
  const tri = (a: V3, b: V3, c: V3, want: V3): void => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const ok = n[0] * want[0] + n[1] * want[1] + n[2] * want[2] >= 0;
    pos.push(...a, ...(ok ? b : c), ...(ok ? c : b));
  };
  for (let i = 1; i + 1 < poly.length; i++) {
    const [p0, p1, p2] = [poly[0]!, poly[i]!, poly[i + 1]!];
    tri([p0[0], top, p0[1]], [p1[0], top, p1[1]], [p2[0], top, p2[1]], [0, 1, 0]);
    tri([p0[0], bottom, p0[1]], [p1[0], bottom, p1[1]], [p2[0], bottom, p2[1]], [0, -1, 0]);
  }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const out: V3 = [(a[0] + b[0]) / 2 - cx, 0, (a[1] + b[1]) / 2 - cz];
    tri([a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], out);
    tri([a[0], bottom, a[1]], [b[0], top, b[1]], [a[0], top, a[1]], out);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return finish(g);
}

/** Horizontal quad (decals) centred at origin, size w×d, uv rect from an atlas cell. */
export function decalQuad(w: number, d: number, uv: [number, number, number, number], color?: THREE.Color, alpha = 1): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  const ng = g.toNonIndexed();
  g.dispose();
  const uvs = ng.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uv[0] + uvs.getX(i) * (uv[2] - uv[0]), uv[1] + uvs.getY(i) * (uv[3] - uv[1]));
  const c = color ?? new THREE.Color(1, 1, 1);
  const col = new Float32Array(uvs.count * 3);
  for (let i = 0; i < uvs.count; i++) {
    col[i * 3] = c.r * alpha;
    col[i * 3 + 1] = c.g * alpha;
    col[i * 3 + 2] = c.b * alpha;
  }
  ng.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return finish(ng, { lift: false });
}

/** Vertical quad facing +Z (signs, windows, banners). */
export function wallQuad(w: number, h: number, uv: [number, number, number, number] = [0, 0, 1, 1]): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const ng = g.toNonIndexed();
  g.dispose();
  const uvs = ng.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uv[0] + uvs.getX(i) * (uv[2] - uv[0]), uv[1] + uvs.getY(i) * (uv[3] - uv[1]));
  return finish(ng, { edgeBoost: 0, lift: false });
}

/** Extruded 2D shape (pick-up icons, chevrons) with a small bevel, centred, depth along Z. */
export function extrude(shape: THREE.Shape, depth: number, bevel = 0.03): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 10 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return finish(g, { edgeBoost: 0.1, lift: false });
}

/**
 * Collects geometries per material and merges them into one mesh per material.
 * The world's static set and the dressing go through this (few draw calls).
 */
export class Batch {
  private readonly groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  constructor(
    readonly castShadow = true,
    readonly receiveShadow = true,
    /**
     * Merge colour variants of one material into its white twin (colour baked into vertex
     * colours; materials.ts tintTwin): every material that has a twin, or only those `tintMerge` accepts.
     */
    public tintMerge: boolean | ((m: THREE.Material) => boolean) = false,
  ) {}

  add(mat: THREE.Material, g: THREE.BufferGeometry): void {
    if (g.index || !g.getAttribute('color') || !g.getAttribute('aLift') || !g.getAttribute('uv')) g = finish(g, { lift: false });
    if (this.tintMerge === true || (this.tintMerge && this.tintMerge(mat))) {
      const twin = tintTwin(mat);
      if (twin) {
        const col = (g.getAttribute('color') as THREE.BufferAttribute).clone();
        const c = twin.tint;
        for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * c.r, col.getY(i) * c.g, col.getZ(i) * c.b);
        g.setAttribute('color', col);
        mat = twin.mat;
      }
    }
    const list = this.groups.get(mat) ?? [];
    list.push(g);
    this.groups.set(mat, list);
  }

  /**
   * Add every mesh under `obj` (its own transform included; single-material meshes only) to the
   * batch, so a built multi-part object (a prop) merges with the rest of the static set.
   * Coordinates are relative to obj's parent, or world coordinates with `space` null.
   */
  addObject(obj: THREE.Object3D, space: THREE.Object3D | null | undefined = obj.parent): void {
    obj.updateMatrixWorld(true);
    const inv = space ? space.matrixWorld.clone().invert() : new THREE.Matrix4();
    obj.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || Array.isArray(o.material) || !o.geometry.getAttribute('position')) return;
      const g = (o.geometry as THREE.BufferGeometry).clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      this.add(o.material, g);
    });
  }

  /** Shorthand: chamfered box at pos with yaw (degrees). */
  box(mat: THREE.Material, size: V3, pos: V3, rotY = 0, bevel = 0.05, rot?: THREE.Euler): void {
    this.add(mat, place(chamferBox(size[0], size[1], size[2], bevel), pos, rotY, rot));
  }

  cyl(mat: THREE.Material, r: number, h: number, pos: V3, segments = 12, bevel = 0.03, rot?: THREE.Euler, rotY = 0): void {
    this.add(mat, place(chamferCylinder(r, h, bevel, segments), pos, rotY, rot));
  }

  get size(): number {
    let n = 0;
    for (const l of this.groups.values()) n += l.length;
    return n;
  }

  /**
   * `cut`: draw with the cutaway material variants (enterable houses, materials.ts CUTAWAY).
   * `far`: draw with the unlit backdrop variants (materials.ts farTwin; nothing outside the
   * playable bounds pays for per-pixel lighting).
   */
  build(name = 'batch', opts: { castShadow?: (m: THREE.Material) => boolean; cut?: boolean; far?: boolean } = {}): THREE.Group {
    const root = new THREE.Group();
    root.name = name;
    for (const [mat, list] of this.groups) {
      if (!list.length) continue;
      const merged = list.length === 1 ? list[0]! : mergeGeometries(list, false);
      if (list.length > 1) for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, opts.cut ? (cutTwin(mat) ?? mat) : opts.far ? (farTwin(mat) ?? mat) : mat);
      const transparent = (mat as THREE.Material).transparent;
      mesh.castShadow = !transparent && (opts.castShadow ? opts.castShadow(mat) : this.castShadow);
      mesh.receiveShadow = this.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      if (transparent) mesh.renderOrder = 2;
      root.add(mesh);
    }
    this.groups.clear();
    return root;
  }
}

/**
 * Merge every static mesh under `group` (except objects in `keep` and their subtrees, and
 * sprites/points) into one mesh per material, parented to `group`. Cuts draw calls for
 * multi-part objects (props, pedestals, pads) without changing how they look.
 */
export function mergeStatic(group: THREE.Object3D, keep: THREE.Object3D[] = []): void {
  group.updateMatrixWorld(true);
  const inv = group.matrixWorld.clone().invert();
  const keepSet = new Set(keep);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const cast = new Map<THREE.Material, boolean>();
  const remove: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D): void => {
    if (keepSet.has(o)) return;
    // a part-kit mesh (robot material attributes) is one merged mesh already: left as it is
    if (o instanceof THREE.Mesh && o.geometry.getAttribute('aMat')) return;
    if (o instanceof THREE.Mesh && !Array.isArray(o.material) && o.geometry.getAttribute('position')) {
      const g = finish(o.geometry.clone(), { lift: false });
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      const list = byMat.get(o.material) ?? [];
      list.push(g);
      byMat.set(o.material, list);
      cast.set(o.material, (cast.get(o.material) ?? false) || o.castShadow);
      remove.push(o);
    }
    for (const c of o.children) walk(c);
  };
  for (const c of group.children) walk(c);
  for (const m of remove) {
    // keep children that were not merged (e.g. kept sub-objects) by re-parenting them
    for (const c of [...m.children]) if (!remove.includes(c as THREE.Mesh)) group.attach(c);
    m.parent?.remove(m);
  }
  for (const [mat, list] of byMat) {
    const merged = list.length === 1 ? list[0]! : mergeGeometries(list, false);
    if (list.length > 1) for (const g of list) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = cast.get(mat) ?? false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

/**
 * Stop recomposing the matrices of a built static subtree every frame (matrixAutoUpdate off,
 * matrices composed once). Subtrees `keep` accepts (animated pieces) are left alone.
 */
export function freezeStatic(root: THREE.Object3D, keep: (o: THREE.Object3D) => boolean = () => false): void {
  const walk = (o: THREE.Object3D): void => {
    if (keep(o)) return;
    o.matrixAutoUpdate = false;
    o.updateMatrix();
    for (const c of o.children) walk(c);
  };
  walk(root);
  root.updateMatrixWorld(true);
}
