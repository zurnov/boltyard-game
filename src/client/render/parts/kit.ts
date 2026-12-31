// Modelling kit for robot parts.
//
//   definePart('id', (k) => { k.rbox(M.paint, [w,h,d], [x,y,z]); ... }, rig?)
//
// A Kit collects primitives (shapes.ts) with a material spec (M.*). build() bakes them into
// ONE BufferGeometry per part: per-vertex colour, paint/team masks, metalness, roughness,
// glow, pattern, wear, chipped-edge factor and baked ambient occlusion (SDF proxies of the
// primitives), plus skin indices when the part has moving bones (wheels, legs, recoil...).
// The geometry is built once per part id and shared; each instance gets its own bones and a
// material from materials/robotMaterial (one per paint/team/damage). A part = 1 draw call.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { PATTERN, robotMaterial, type PatternName } from '../materials/robotMaterial';
import { STENCIL, type StencilName } from '../materials/textures';
import * as S from './shapes';
import { separateFlush } from '../flushPieces';
import type { PartAnimInput, PartView } from './registry';

export interface PartColors {
  paint: THREE.Color;
  team: THREE.Color;
}

/** Legacy colour-role name (kept for callers of the Stage 2 API). */
export type ColorRole = 'paint' | 'team' | 'dark' | 'metal' | 'light' | 'glow' | 'teamGlow' | `#${string}`;

export interface MatSpec {
  color: number;
  paint?: number;
  team?: number;
  metal?: number;
  glow?: number;
  rough?: number;
  pattern?: PatternName;
  wear?: number;
}

const paintOf = (color: number, extra: Partial<MatSpec> = {}): MatSpec => ({ color, rough: 0.55, wear: 0.5, ...extra });

/** Material presets. Fixed paints are coloured enamel that wears like the module paint. */
export const M = {
  paint: { color: 0xffffff, paint: 1, rough: 0.55, wear: 0.5 } as MatSpec,
  paintPanel: { color: 0xffffff, paint: 1, rough: 0.55, wear: 0.55, pattern: 'panel' } as MatSpec,
  team: { color: 0xffffff, team: 1, rough: 0.5, wear: 0.45 } as MatSpec,
  teamGlow: { color: 0xffffff, team: 1, glow: 1, rough: 0.3 } as MatSpec,
  glow: { color: 0xbff4ff, glow: 1, rough: 0.3 } as MatSpec,
  warmGlow: { color: 0xffc86a, glow: 1, rough: 0.3 } as MatSpec,
  hotGlow: { color: 0xff7a2a, glow: 1, rough: 0.3 } as MatSpec,
  greenGlow: { color: 0x8dff7a, glow: 1, rough: 0.3 } as MatSpec,
  purpleGlow: { color: 0xd49bff, glow: 1, rough: 0.3 } as MatSpec,
  steel: { color: 0x9ba2a8, metal: 0.6, rough: 0.36, pattern: 'brushed' } as MatSpec,
  chrome: { color: 0xdfe4ea, metal: 0.8, rough: 0.22 } as MatSpec,
  dark: { color: 0x3a3d44, metal: 0.3, rough: 0.5, wear: 0.35 } as MatSpec,
  iron: { color: 0x55585e, metal: 0.55, rough: 0.45, pattern: 'brushed' } as MatSpec,
  rubber: { color: 0x2a292c, rough: 0.92, pattern: 'rubber' } as MatSpec,
  brass: { color: 0xd5a24a, metal: 0.7, rough: 0.3 } as MatSpec,
  copper: { color: 0xc9733f, metal: 0.65, rough: 0.33 } as MatSpec,
  glass: { color: 0xaee3ff, metal: 0.2, rough: 0.12, glow: 0.12 } as MatSpec,
  hazard: { color: 0xf3b532, rough: 0.55, wear: 0.4, pattern: 'hazard' } as MatSpec,
  checker: { color: 0xf1ead8, rough: 0.5, wear: 0.4, pattern: 'checker' } as MatSpec,
  cream: paintOf(0xf0e2bf),
  red: paintOf(0xd8432c),
  mustard: paintOf(0xe9a82a),
  orange: paintOf(0xf07a24),
  teal: paintOf(0x2e9d96),
  olive: paintOf(0x7b8a3c),
  navy: paintOf(0x2d4c7c),
  sky: paintOf(0x5fb4e3),
  mint: paintOf(0x7fd3a8),
  plum: paintOf(0x7d4a8c),
  brick: paintOf(0xa84a32),
  green: paintOf(0x46a35a),
  blue: paintOf(0x2f7fd0),
  yellow: paintOf(0xf2c94c),
  black: paintOf(0x232327, { wear: 0.4 }),
  white: paintOf(0xeeeae2),
  wood: paintOf(0x9a6a3e, { wear: 0.2 }),
  ink: { color: 0xf3efe2, rough: 0.6, wear: 0.6, pattern: 'decal' } as MatSpec,
  inkDark: { color: 0x1e1e22, rough: 0.6, wear: 0.6, pattern: 'decal' } as MatSpec,
  inkRed: { color: 0xc8321f, rough: 0.6, wear: 0.5, pattern: 'decal' } as MatSpec,
  inkTeam: { color: 0xffffff, team: 1, rough: 0.6, wear: 0.4, pattern: 'decal' } as MatSpec,
};

export type V3 = [number, number, number];
type Rot = V3 | undefined;

interface Proxy {
  inv: THREE.Matrix4;
  c: THREE.Vector3;
  half: THREE.Vector3;
  sphere: THREE.Sphere;
}

interface Prim {
  geo: THREE.BufferGeometry;
  mat: MatSpec;
  bone: number;
  edge: Float32Array;
  proxy: Proxy | null;
  occ: boolean;
}

export interface BoneDef {
  name: string;
  parent: number;
  pos: THREE.Vector3;
  jiggle?: JiggleSpec;
}

export interface JiggleSpec {
  /** Spring stiffness (1/s²) and damping (1/s). */
  k: number;
  damp: number;
  /** Radians of tilt per m/s² of acceleration. */
  gain: number;
  max: number;
}

export interface SocketDef {
  name: string;
  pos: THREE.Vector3;
  bone: number;
}

export interface PartTemplate {
  geometry: THREE.BufferGeometry;
  bones: BoneDef[];
  sockets: SocketDef[];
  tris: number;
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

function matrixOf(p: V3 = [0, 0, 0], r: Rot, s: number | V3 = 1): THREE.Matrix4 {
  _e.set(r?.[0] ?? 0, r?.[1] ?? 0, r?.[2] ?? 0);
  _q.setFromEuler(_e);
  if (typeof s === 'number') _s.set(s, s, s);
  else _s.set(s[0], s[1], s[2]);
  return new THREE.Matrix4().compose(new THREE.Vector3(p[0], p[1], p[2]), _q, _s);
}

function edgeFactor(kind: S.EdgeKind, nx: number, ny: number, nz: number): number {
  switch (kind) {
    case 'box':
      return Math.min(1, (1 - Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz))) * 2.6);
    case 'lathe':
      return Math.min(1, (1 - Math.max(Math.abs(ny), Math.hypot(nx, nz))) * 3.6);
    case 'extrude':
      return Math.min(1, (1 - Math.max(Math.abs(nz), Math.hypot(nx, ny))) * 3.6);
    default:
      return 0;
  }
}

/**
 * Low LOD drops non-glowing primitives smaller than this bounding radius (m): pieces under ~4 cm
 * across, a few pixels when the switch happens (~350 px tall). Larger small pieces (pupils, buttons,
 * caps) stay: at 4.5 cm radius they vanished visibly at the switch.
 */
export const LOW_CULL_RADIUS = 0.02;
/** The far level (robots under ~100 px tall) drops non-glowing primitives smaller than this (m). */
export const FAR_CULL_RADIUS = 0.1;

/**
 * How far (m) a piece flush with a different-looking piece is drawn proud of it: above the depth
 * buffer's step on a robot up to ~25 m away (24-bit, near 0.1 m: about 0.4 mm there), well under
 * anything the eye reads on a part. Robot parts flush with each other move half this
 * (robotModel.ts), so a moved part never lands on a plane a piece was drawn out to.
 */
export const FLUSH_STEP = 0.002;

const lookOf = (m: MatSpec): string => `${m.color}|${m.paint ?? 0}|${m.team ?? 0}|${m.metal ?? 0}|${m.glow ?? 0}|${m.rough ?? 0}|${m.pattern ?? ''}|${m.wear ?? 0}`;

export class Kit {
  private prims: Prim[] = [];
  private separated = false;
  readonly bones: BoneDef[] = [{ name: 'root', parent: -1, pos: new THREE.Vector3() }];
  readonly sockets: SocketDef[] = [];
  private cur = 0;
  /** Optional transform applied to everything added (see `group`). */
  private stack: THREE.Matrix4[] = [];

  /** Add any geometry with a material, transform and options. */
  add(geo: THREE.BufferGeometry, mat: MatSpec, p?: V3, r?: Rot, s: number | V3 = 1, occ = true): this {
    const kind = (geo.userData.edge as S.EdgeKind | undefined) ?? 'none';
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    const n = g.getAttribute('normal');
    const edge = new Float32Array(n.count);
    const src = g.getAttribute('edgeSrc');
    for (let i = 0; i < n.count; i++) edge[i] = src ? src.getX(i) : edgeFactor(kind, n.getX(i), n.getY(i), n.getZ(i));
    let proxy: Proxy | null = null;
    if (occ) {
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      const c = bb.getCenter(new THREE.Vector3());
      const half = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      if (Math.min(half.x, half.y, half.z) > 0.012) proxy = { inv: new THREE.Matrix4(), c, half, sphere: new THREE.Sphere() };
    }
    let m = matrixOf(p, r, s);
    for (let i = this.stack.length - 1; i >= 0; i--) m = this.stack[i]!.clone().multiply(m);
    if (S.quality.low && !mat.glow) {
      // distance / shadow LOD: tiny non-glowing pieces are a few pixels at 8 m+ — drop them
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (g.boundingSphere!.radius * m.getMaxScaleOnAxis() < (S.quality.far ? FAR_CULL_RADIUS : LOW_CULL_RADIUS)) return this;
    }
    g = g === geo ? g.clone() : g;
    g.applyMatrix4(m);
    if (proxy) {
      proxy.inv.copy(m).invert();
      const corner = proxy.half.length();
      proxy.sphere.center.copy(proxy.c).applyMatrix4(m);
      proxy.sphere.radius = corner * Math.max(m.getMaxScaleOnAxis(), 1e-3);
    }
    this.prims.push({ geo: g, mat, bone: this.cur, edge, proxy, occ });
    return this;
  }

  /** Apply a transform to everything added inside `fn`. */
  group(p: V3, r: Rot, fn: () => void, s: number | V3 = 1): this {
    this.stack.push(matrixOf(p, r, s));
    fn();
    this.stack.pop();
    return this;
  }

  /** Call fn(+1) then fn(-1) — for left/right symmetric details. */
  sym(fn: (s: 1 | -1) => void): this {
    fn(1);
    fn(-1);
    return this;
  }

  /** Declare a bone at a part-space position; returns its name. */
  bone(name: string, pos: V3, parent = 'root', jiggle?: JiggleSpec): string {
    const pi = this.bones.findIndex((b) => b.name === parent);
    this.bones.push({ name, parent: Math.max(0, pi), pos: new THREE.Vector3(...pos), jiggle });
    return name;
  }

  /** Add primitives bound to a bone. */
  on(name: string, fn: () => void): this {
    const prev = this.cur;
    const i = this.bones.findIndex((b) => b.name === name);
    this.cur = i < 0 ? 0 : i;
    fn();
    this.cur = prev;
    return this;
  }

  /**
   * Build another registered part (e.g. a robot barrel) into this kit, placed at p / r / s inside
   * the current `group` transform: its root bone becomes `parent`, its other bones are added
   * under their own names (placed by the same transform), its sockets come along. Used by the
   * deployed devices, so a turret's gun is the robot barrel of its weapon family.
   */
  embed(id: string, parent: string, p: V3 = [0, 0, 0], r?: Rot, s: number | V3 = 1): this {
    const d = defs.get(id);
    if (!d) throw new Error(`embed: no part ${id}`);
    const sub = new Kit();
    d.build(sub);
    let m = matrixOf(p, r, s);
    for (let i = this.stack.length - 1; i >= 0; i--) m = this.stack[i]!.clone().multiply(m);
    const inv = m.clone().invert();
    const scale = m.getMaxScaleOnAxis();
    const boneMap = sub.bones.map((b, i) => {
      if (i === 0) {
        const pi = this.bones.findIndex((x) => x.name === parent);
        if (pi < 0) throw new Error(`embed: no bone '${parent}'`);
        return pi;
      }
      const pi = sub.bones[b.parent]!.name;
      this.bone(b.name, b.pos.clone().applyMatrix4(m).toArray() as V3, b.parent === 0 ? parent : pi, b.jiggle);
      return this.bones.length - 1;
    });
    for (const pr of sub.prims) {
      pr.geo.applyMatrix4(m);
      if (pr.proxy) {
        pr.proxy.inv.multiply(inv);
        pr.proxy.sphere.center.applyMatrix4(m);
        pr.proxy.sphere.radius *= scale;
      }
      this.prims.push({ ...pr, bone: boneMap[pr.bone]! });
    }
    for (const sk of sub.sockets) this.sockets.push({ name: sk.name, pos: sk.pos.clone().applyMatrix4(m), bone: boneMap[sk.bone]! });
    return this;
  }

  socket(name: string, pos: readonly number[], bone?: string): this {
    const bi = bone ? Math.max(0, this.bones.findIndex((b) => b.name === bone)) : 0;
    this.sockets.push({ name, pos: new THREE.Vector3(pos[0] ?? 0, pos[1] ?? 0, pos[2] ?? 0), bone: bi });
    return this;
  }

  // ---------------------------------------------------------------- primitives

  /** Plain box — only for small details (links, slats, lugs). */
  box(mat: MatSpec, size: V3, p?: V3, r?: Rot): this {
    const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
    g.userData.edge = 'none';
    return this.add(g, mat, p, r);
  }
  rbox(mat: MatSpec, size: V3, p?: V3, r?: Rot, radius?: number, seg = Math.max(...size) > 0.4 ? 2 : 1): this {
    return this.add(S.roundedBox(size[0], size[1], size[2], radius, seg), mat, p, r);
  }
  /** Bevelled cylinder along Y (use r to orient). */
  can(mat: MatSpec, rBot: number, rTop: number, h: number, p?: V3, r?: Rot, seg = 18, bevel?: number): this {
    return this.add(S.can(rBot, rTop, h, bevel, seg), mat, p, r);
  }
  /** Bevelled cylinder along X. */
  canX(mat: MatSpec, rad: number, w: number, p?: V3, seg = 18, bevel?: number): this {
    return this.can(mat, rad, rad, w, p, [0, 0, Math.PI / 2], seg, bevel);
  }
  /** Bevelled cylinder along Z. */
  canZ(mat: MatSpec, rBack: number, rFront: number, len: number, p?: V3, seg = 16, bevel?: number): this {
    return this.can(mat, rBack, rFront, len, p, [Math.PI / 2, 0, 0], seg, bevel);
  }
  lathe(mat: MatSpec, prof: S.P2[], p?: V3, r?: Rot, seg = 18, s: number | V3 = 1): this {
    return this.add(S.lathe(prof, seg, 0, Math.PI * 2, maxScale(s)), mat, p, r, s);
  }
  /** Lathe whose axis points along +Z (profile y → z). */
  latheZ(mat: MatSpec, prof: S.P2[], p?: V3, seg = 16, s: number | V3 = 1): this {
    return this.add(S.lathe(prof, seg, 0, Math.PI * 2, maxScale(s)), mat, p, [Math.PI / 2, 0, 0], s);
  }
  /** `exact`: keep `seg` as given (a ring the eye reads as a circle: eye rims, portholes). */
  ring(mat: MatSpec, rOut: number, rIn: number, h: number, p?: V3, r?: Rot, seg = 20, exact = false): this {
    return this.add(S.ring(rOut, rIn, h, seg, exact ? Infinity : 1), mat, p, r);
  }
  sphere(mat: MatSpec, rad: number, p?: V3, s: number | V3 = 1, seg = 14, r?: Rot): this {
    return this.add(S.sphere(rad, seg, Math.max(6, Math.round(seg * 0.6)), Math.PI, maxScale(s)), mat, p, r, s);
  }
  /** `exact`: keep `seg` as given (eye lenses, portholes). */
  dome(mat: MatSpec, rad: number, p?: V3, r?: Rot, s: number | V3 = 1, seg = 16, exact = false): this {
    return this.add(S.sphere(rad, seg, Math.max(5, Math.round(seg / 3)), Math.PI / 2, exact ? Infinity : maxScale(s)), mat, p, r, s);
  }
  torus(mat: MatSpec, R: number, rad: number, p?: V3, r?: Rot, tubular = 22): this {
    const tub = Math.max(10, Math.min(tubular, Math.round(R * 70)));
    return this.add(S.torus(R, rad, rad < 0.025 ? 5 : 6, tub), mat, p, r, 1, false);
  }
  capsule(mat: MatSpec, rad: number, len: number, p?: V3, r?: Rot): this {
    return this.add(S.capsule(rad, len), mat, p, r);
  }
  /** Capsule-like limb between two points. */
  limb(mat: MatSpec, a: V3, b: V3, rad: number): this {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    return this.add(S.capsule(rad, Math.max(0.001, len), 3, 10), mat, [mid.x, mid.y, mid.z], [e.x, e.y, e.z]);
  }
  /** Bevelled cylinder between two points. */
  rod(mat: MatSpec, a: V3, b: V3, rad: number, seg = 10): this {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    return this.add(S.can(rad, rad, len, rad * 0.3, seg), mat, [mid.x, mid.y, mid.z], [e.x, e.y, e.z]);
  }
  tube(mat: MatSpec, pts: V3[], rad: number, tubular = 20, closed = false): this {
    return this.add(S.tube(pts, rad, tubular, 6, closed), mat, undefined, undefined, 1, false);
  }
  cable(mat: MatSpec, a: V3, b: V3, rad = 0.025, sag = 0.08): this {
    if (S.quality.low) return this; // tertiary detail: full LOD only
    return this.add(S.cable(a, b, rad, sag), mat, undefined, undefined, 1, false);
  }
  spring(mat: MatSpec, rad: number, h: number, turns: number, wire: number, p?: V3, r?: Rot): this {
    if (S.quality.low) return this; // tertiary detail: full LOD only
    return this.add(S.spring(rad, h, turns, wire), mat, p, r, 1, false);
  }
  extrude(mat: MatSpec, shape: THREE.Shape, depth: number, p?: V3, r?: Rot, bevel = 0.03, s: number | V3 = 1): this {
    return this.add(S.extrude(shape, depth, bevel), mat, p, r, s);
  }
  /** Extruded rounded-rect plate; lies in XY, thickness along Z (rotate to orient). */
  plate(mat: MatSpec, w: number, h: number, t: number, p?: V3, r?: Rot, radius = Math.min(w, h) * 0.2, bevel = Math.min(t * 0.4, 0.03)): this {
    return this.add(S.extrude(S.roundedRectShape(w, h, radius), t, bevel, 6, 2, radius), mat, p, r);
  }
  /** Side profile plate: polygon in the ZY plane (x = z, y = y), extruded along X. */
  profileX(mat: MatSpec, pts: S.P2[], width: number, p?: V3, radius: number | number[] = 0.06, bevel = 0.03): this {
    return this.add(S.extrude(S.roundedPolyShape(pts, radius), width, bevel, 6, 2, maxOf(radius)), mat, p, [0, -Math.PI / 2, 0]);
  }
  /** Front profile plate: polygon in the XY plane, extruded along Z. */
  profileZ(mat: MatSpec, pts: S.P2[], depth: number, p?: V3, radius: number | number[] = 0.06, bevel = 0.03, r?: Rot): this {
    return this.add(S.extrude(S.roundedPolyShape(pts, radius), depth, bevel, 6, 2, maxOf(radius)), mat, p, r);
  }
  gear(mat: MatSpec, rOut: number, teeth: number, t: number, p?: V3, r?: Rot, hole = 0): this {
    return this.add(S.gear(rOut, teeth, t, hole), mat, p, r);
  }
  tyre(mat: MatSpec, rad: number, w: number, p?: V3, lugs = 14): this {
    return this.add(S.tyre(rad, w, lugs), mat, p);
  }
  /** Hex bolt; `dir` = surface normal it sticks out of. */
  bolt(mat: MatSpec, size: number, p: V3, dir: V3 = [0, 0, 1]): this {
    if (S.quality.low) return this; // tertiary detail: full LOD only
    return this.add(S.hexBolt(size), mat, p, eulerFromY(dir), 1, false);
  }
  rivet(mat: MatSpec, size: number, p: V3, dir: V3 = [0, 0, 1]): this {
    if (S.quality.low) return this; // tertiary detail: full LOD only
    return this.add(S.rivet(size), mat, p, eulerFromY(dir), 1, false);
  }
  /** n rivets evenly from a to b on a surface with normal `dir`. */
  rivets(mat: MatSpec, a: V3, b: V3, n: number, size: number, dir: V3 = [0, 0, 1]): this {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      this.rivet(mat, size, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], dir);
    }
    return this;
  }
  /** Vent grille: n slats in a rounded frame, facing +Z (rotate with r). */
  grille(frame: MatSpec, slat: MatSpec, w: number, h: number, n: number, p: V3, r?: Rot): this {
    return this.group(p, r, () => {
      this.plate(frame, w, h, 0.04, [0, 0, 0], undefined, Math.min(w, h) * 0.25, 0.012);
      this.rbox(M.dark, [w * 0.86, h * 0.8, 0.03], [0, 0, 0.012], undefined, 0.01, 1);
      for (let i = 0; i < n; i++) {
        const y = -h * 0.36 + (i + 0.5) * ((h * 0.72) / n);
        // every slat on the low level too (12 triangles each): half the slats reads as a different grille
        if (!S.quality.far || i % 2 === 0) this.box(slat, [w * 0.8, (h * 0.5) / n, 0.035], [0, y, 0.03], [-0.5, 0, 0]);
      }
    });
  }
  /** Round lamp facing +Z: bezel ring + glowing lens. */
  lamp(bezel: MatSpec, lens: MatSpec, rad: number, p: V3, r?: Rot): this {
    // lamps read as circles (eyes, headlights): they keep their full segment counts
    return this.group(p, r, () => {
      this.add(S.ring(rad * 1.25, rad * 0.85, rad * 0.5, 16, Infinity), bezel, [0, 0, 0], [Math.PI / 2, 0, 0]);
      this.add(S.sphere(rad * 0.92, 14, 5, Math.PI / 2, Infinity), lens, [0, 0, 0.02], [Math.PI / 2, 0, 0], [1, 0.55, 1]);
    });
  }
  /** Gauge dial facing +Z. */
  gauge(p: V3, rad: number, r?: Rot, needle: MatSpec = M.red): this {
    // a light dial on a painted body: it would vanish visibly at the full -> low switch
    if (S.quality.far) return this;
    return this.group(p, r, () => {
      this.add(S.ring(rad * 1.15, rad * 0.9, rad * 0.35, S.quality.low ? 10 : 16, Infinity), M.brass, [0, 0, 0], [Math.PI / 2, 0, 0]);
      this.can(M.cream, rad * 0.92, rad * 0.92, 0.02, [0, 0, 0], [Math.PI / 2, 0, 0], 16, 0.005);
      this.rbox(needle, [rad * 0.12, rad * 0.8, 0.012], [rad * 0.18, rad * 0.25, 0.02], [0, 0, -0.6], 0.004, 1);
      this.can(M.dark, rad * 0.14, rad * 0.14, 0.03, [0, 0, 0.02], [Math.PI / 2, 0, 0], 8);
    });
  }
  /** Stencil decal on a surface: quad facing +Z after rotation r, floated by 3 mm. */
  decal(name: StencilName, ink: MatSpec, p: V3, size: number, r?: Rot, h?: number): this {
    // markings stay on the low level (two triangles each; a missing number plate gives the switch
    // away); the far level (under ~100 px tall) drops them
    if (S.quality.far) return this;
    const g = S.stencilQuad(STENCIL[name], size, h ?? size);
    g.translate(0, 0, 0.004);
    return this.add(g, ink, p, r, 1, false);
  }
  /** Two-digit stencilled number. */
  number(n: number, ink: MatSpec, p: V3, size: number, r?: Rot): this {
    const s = String(n).padStart(2, '0').slice(-2);
    return this.group(p, r, () => {
      this.decal(`d${s[0]}` as StencilName, ink, [-size * 0.36, 0, 0], size);
      this.decal(`d${s[1]}` as StencilName, ink, [size * 0.36, 0, 0], size);
    });
  }
  /** Antenna: thin rod with a ball tip; put it on a jiggle bone. */
  antenna(p: V3, len: number, tip: MatSpec = M.teamGlow, rad = 0.012): this {
    this.can(M.dark, rad * 3, rad * 2.5, 0.05, [p[0], p[1] + 0.025, p[2]], undefined, 8);
    this.can(M.steel, rad, rad * 0.8, len, [p[0], p[1] + len / 2, p[2]], undefined, 6, rad * 0.3);
    return this.sphere(tip, rad * 3.2, [p[0], p[1] + len, p[2]], 1, 8);
  }

  // ---------------------------------------------------------------- bake

  build(): PartTemplate {
    const prims = this.prims;
    // pieces flush with a piece that looks different flicker (z-fighting): the smaller one is drawn
    // a hair larger (render/flushPieces.ts); once per kit, as build() may be called again
    if (!this.separated) {
      this.separated = true;
      separateFlush(
        prims.filter((pr) => !pr.geo.index).map((pr) => ({ pos: pr.geo.getAttribute('position').array as Float32Array, look: lookOf(pr.mat) })),
        FLUSH_STEP,
      );
    }
    // AO proxies near each primitive.
    const proxies = prims.map((pr) => pr.proxy);
    let total = 0;
    for (const pr of prims) total += pr.geo.getAttribute('position').count;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const col = new Float32Array(total * 3);
    const mat = new Float32Array(total * 4);
    const aux = new Float32Array(total * 4);
    const edg = new Float32Array(total);
    const skinned = this.bones.length > 1;
    const si = skinned ? new Uint16Array(total * 4) : null;
    const sw = skinned ? new Float32Array(total * 4) : null;
    const c = new THREE.Color();
    const q = new THREE.Vector3();
    const local = new THREE.Vector3();
    const tmpS = new THREE.Sphere();
    let o = 0;
    const steps = [0.045, 0.1, 0.18, 0.3];
    const wts = [1.0, 0.75, 0.5, 0.32];
    for (let pi = 0; pi < prims.length; pi++) {
      const pr = prims[pi]!;
      const p = pr.geo.getAttribute('position');
      const n = pr.geo.getAttribute('normal');
      const u = pr.geo.getAttribute('uv');
      pr.geo.computeBoundingSphere();
      tmpS.copy(pr.geo.boundingSphere!);
      tmpS.radius += 0.35;
      const near: Proxy[] = [];
      for (let j = 0; j < proxies.length; j++) {
        const px = proxies[j];
        if (!px || j === pi || prims[j]!.bone !== pr.bone && prims[j]!.bone !== 0 && pr.bone !== 0) continue;
        if (px.sphere.intersectsSphere(tmpS)) near.push(px);
      }
      c.setHex(pr.mat.color);
      const pattern = PATTERN[pr.mat.pattern ?? 'plain'];
      const decal = pr.mat.pattern === 'decal';
      for (let i = 0; i < p.count; i++) {
        const k = o + i;
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        _v.set(n.getX(i), n.getY(i), n.getZ(i)).normalize();
        pos[k * 3] = x;
        pos[k * 3 + 1] = y;
        pos[k * 3 + 2] = z;
        nor[k * 3] = _v.x;
        nor[k * 3 + 1] = _v.y;
        nor[k * 3 + 2] = _v.z;
        // uv only feeds the stencil decal pattern: elsewhere it stays 0 so seams can share vertices
        if (decal) {
          uv[k * 2] = u.getX(i);
          uv[k * 2 + 1] = u.getY(i);
        }
        col[k * 3] = c.r;
        col[k * 3 + 1] = c.g;
        col[k * 3 + 2] = c.b;
        mat[k * 4] = pr.mat.paint ?? 0;
        mat[k * 4 + 1] = pr.mat.team ?? 0;
        mat[k * 4 + 2] = pr.mat.metal ?? 0;
        mat[k * 4 + 3] = pr.mat.glow ?? 0;
        // Baked AO: SDF samples along the normal against nearby primitive proxies.
        let occ = 0;
        if (near.length) {
          for (let s = 0; s < steps.length; s++) {
            const d = steps[s]!;
            q.set(x + _v.x * d, y + _v.y * d, z + _v.z * d);
            let dmin = 1e9;
            for (const px of near) {
              local.copy(q).applyMatrix4(px.inv).sub(px.c);
              const dx = Math.abs(local.x) - px.half.x;
              const dy = Math.abs(local.y) - px.half.y;
              const dz = Math.abs(local.z) - px.half.z;
              const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
              const ins = Math.min(Math.max(dx, dy, dz), 0);
              const dd = out + ins;
              if (dd < dmin) dmin = dd;
            }
            occ += (Math.max(0, d - dmin) / d) * wts[s]!;
          }
        }
        const sky = 0.8 + 0.2 * (_v.y * 0.5 + 0.5);
        const ao = pr.mat.glow ? 1 : Math.max(0.18, Math.min(1, 1 - occ * 0.42)) * sky;
        aux[k * 4] = ao;
        aux[k * 4 + 1] = pattern;
        aux[k * 4 + 2] = pr.mat.rough ?? 0.55;
        aux[k * 4 + 3] = pr.mat.wear ?? 0.3;
        edg[k] = pr.edge[i] ?? 0;
        if (si && sw) {
          si[k * 4] = pr.bone;
          sw[k * 4] = 1;
        }
      }
      o += p.count;
      pr.geo.dispose();
    }
    const raw = new THREE.BufferGeometry();
    raw.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    raw.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    raw.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    raw.setAttribute('color', new THREE.BufferAttribute(col, 3));
    raw.setAttribute('aMat', new THREE.BufferAttribute(mat, 4));
    raw.setAttribute('aAux', new THREE.BufferAttribute(aux, 4));
    raw.setAttribute('aEdge', new THREE.BufferAttribute(edg, 1));
    if (si && sw) {
      raw.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      raw.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    }
    // Indexed: vertices whose attributes all match are shared (hard edges keep their split
    // normals, so the look is unchanged); the GPU shades each shared vertex once.
    const g = dropDegenerate(mergeVertices(raw));
    raw.dispose();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    // Moving bones can swing outside the bind pose: pad the culling sphere.
    if (skinned && g.boundingSphere) g.boundingSphere.radius += 0.4;
    this.prims = [];
    return { geometry: g, bones: this.bones, sockets: this.sockets, tris: g.index!.count / 3 };
  }
}

/** Remove zero-area triangles (lathe poles, collapsed caps) from an indexed geometry. */
function dropDegenerate(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const idx = g.index!;
  const p = g.getAttribute('position');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const keep: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.getX(t);
    const i1 = idx.getX(t + 1);
    const i2 = idx.getX(t + 2);
    if (i0 === i1 || i1 === i2 || i0 === i2) continue;
    a.fromBufferAttribute(p, i0);
    b.fromBufferAttribute(p, i1).sub(a);
    c.fromBufferAttribute(p, i2).sub(a);
    if (b.cross(c).lengthSq() < 1e-14) continue;
    keep.push(i0, i1, i2);
  }
  if (keep.length !== idx.count) g.setIndex(keep);
  return g;
}

function maxOf(r: number | number[]): number {
  return typeof r === 'number' ? r : Math.max(0, ...r);
}

function maxScale(s: number | V3): number {
  return typeof s === 'number' ? Math.abs(s) : Math.max(Math.abs(s[0]), Math.abs(s[1]), Math.abs(s[2]));
}

function eulerFromY(dir: V3): V3 {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize());
  const e = new THREE.Euler().setFromQuaternion(q);
  return [e.x, e.y, e.z];
}

// ------------------------------------------------------------------ instances

export interface PartInstance {
  root: THREE.Group;
  mesh: THREE.Mesh;
  /** Full mesh, plus the low-detail LOD mesh when there is one. */
  meshes: THREE.Mesh[];
  /**
   * Low-detail shadow caster (when there is a low LOD): on SHADOW_PROXY_LAYER only, so the main
   * camera never draws it; hidden until the robot model switches its shadow detail to 'proxy'.
   */
  shadowProxy: THREE.Mesh | null;
  bones: Map<string, THREE.Bone>;
  bone(name: string): THREE.Bone;
  template: PartTemplate;
}

export interface RigContext extends PartInstance {
  view: PartView;
}

/** Per-instance animation set-up; returns the per-frame animate function. */
export type Rig = (ctx: RigContext) => ((a: PartAnimInput) => void) | void;

const templates = new Map<string, PartTemplate>();
const defs = new Map<string, { build: (k: Kit) => void; rig?: Rig }>();

/**
 * Geometry of the kit `make` builds at a detail level: full, `true` the low level, 'far' the far
 * level (shapes.ts quality: fewer segments, small pieces dropped). A coarser level shades like
 * `full`: chip and AO factors copied from it vertex by vertex.
 */
export function buildLevel(make: () => Kit, low: boolean | 'far' = false, full?: PartTemplate | null): PartTemplate {
  S.quality.low = !!low;
  S.quality.far = low === 'far';
  let t: PartTemplate;
  try {
    t = make().build();
  } finally {
    S.quality.low = false;
    S.quality.far = false;
  }
  if (low && full) matchShading(t.geometry, full.geometry);
  return t;
}

/** A part's geometry: full detail, `true` the low level, 'far' the far level. */
export function templateFor(id: string, low: boolean | 'far' = false): PartTemplate | null {
  const key = low === 'far' ? `${id}|far` : low ? `${id}|low` : id;
  let t = templates.get(key);
  if (t) return t;
  const d = defs.get(id);
  if (!d) return null;
  t = buildLevel(
    () => {
      const k = new Kit();
      d.build(k);
      return k;
    },
    low,
    low ? templateFor(id) : null,
  );
  templates.set(key, t);
  return t;
}

/**
 * Copy the chipped-edge factor (aEdge) and baked AO (aAux.x) of each vertex of a coarser level from
 * the closest full-level vertex of the same colour facing the same way (within 6 cm; distance and
 * normal difference both count, so a rim vertex takes its own rim's value, not the bevel's). Both are
 * computed from the tessellation (profile turns, vertex samples), so a coarser bevel would otherwise
 * chip or grime whole faces that are clean at full detail: a colour shift at the switch.
 */
function matchShading(g: THREE.BufferGeometry, full: THREE.BufferGeometry): void {
  const R = 0.06;
  const fp = full.getAttribute('position');
  const fn = full.getAttribute('normal');
  const fc = full.getAttribute('color');
  const fe = full.getAttribute('aEdge');
  const fa = full.getAttribute('aAux');
  const cell = (x: number): number => Math.floor(x / R);
  const keyOf = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < fp.count; i++) {
    const k = keyOf(cell(fp.getX(i)), cell(fp.getY(i)), cell(fp.getZ(i)));
    let list = grid.get(k);
    if (!list) grid.set(k, (list = []));
    list.push(i);
  }
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const c = g.getAttribute('color');
  const e = g.getAttribute('aEdge') as THREE.BufferAttribute;
  const a = g.getAttribute('aAux') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const cx = cell(x);
    const cy = cell(y);
    const cz = cell(z);
    let best = -1;
    let bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          for (const j of grid.get(keyOf(cx + dx, cy + dy, cz + dz)) ?? []) {
            if (Math.abs(fc.getX(j) - c.getX(i)) + Math.abs(fc.getY(j) - c.getY(i)) + Math.abs(fc.getZ(j) - c.getZ(i)) > 1e-3) continue;
            const dot = fn.getX(j) * n.getX(i) + fn.getY(j) * n.getY(i) + fn.getZ(j) * n.getZ(i);
            if (dot < 0.8) continue;
            const dist = Math.sqrt((fp.getX(j) - x) ** 2 + (fp.getY(j) - y) ** 2 + (fp.getZ(j) - z) ** 2);
            if (dist > R) continue;
            const d = dist / R + (1 - dot) * 4;
            if (d < bestD) {
              bestD = d;
              best = j;
            }
          }
        }
    if (best < 0) continue;
    e.setX(i, fe.getX(best));
    a.setX(i, fa.getX(best));
  }
}

/**
 * `distance < 1e5` (the default): parts are built with their low and far detail levels and a
 * low-detail shadow proxy; the gallery and icons set it to 1e9 to build full detail only.
 * The level shown is picked by the robot model from the robot's size on screen
 * (RobotModel.setDetailFromView); the renderer never switches it by distance. Low detail drops
 * parts under 4.5 cm and halves segments (~45% of the full triangles); far detail (robots under
 * ~100 px tall) keeps only big plain shapes (~15%).
 */
export const lodSettings = { distance: 30 };
/** Fraction of the distance the camera must come back inside before the detail returns (no flicker at the boundary). */
const LOD_HYSTERESIS = 0.12;

/** Layer of the low-detail shadow proxies: the shadow camera renders it, the main camera does not. */
export const SHADOW_PROXY_LAYER = 1;
/** Layer of a robot's merged shadow while it casts into the battle sun's near map (render/shadows/SunShadows.ts). */
export const NEAR_SHADOW_LAYER = 4;

/**
 * Let a shadow-casting light's shadow camera see the robots' shadow proxies (layers 0 and 1;
 * three r187 uses the shadow camera's own layers when they include more than layer 0).
 */
export function enableShadowProxyLayer(light: THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight): void {
  light.shadow.camera.layers.enable(SHADOW_PROXY_LAYER);
}

/**
 * Older API: `setLodDistance(robotModel.root, Infinity)` keeps a robot at full detail (same as
 * RobotModel.keepFullDetail()). Detail is now chosen by size on screen, not distance, so a
 * finite distance only clears that hold.
 */
export function setLodDistance(root: THREE.Object3D, distance: number): void {
  root.userData.fullDetail = distance === Infinity;
}

export function instantiate(t: PartTemplate, colors: PartColors, low?: PartTemplate | null, far?: PartTemplate | null): PartInstance {
  const material = robotMaterial({ paint: colors.paint, team: colors.team });
  const root = new THREE.Group();
  const bones = new Map<string, THREE.Bone>();
  let mesh: THREE.Mesh;
  const boneObjs: THREE.Bone[] = [];
  if (t.bones.length > 1) {
    t.bones.forEach((b) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      boneObjs.push(bone);
      bones.set(b.name, bone);
    });
    t.bones.forEach((b, i) => {
      const bone = boneObjs[i]!;
      if (b.parent >= 0) {
        const parent = t.bones[b.parent]!;
        bone.position.copy(b.pos).sub(parent.pos);
        boneObjs[b.parent]!.add(bone);
      } else bone.position.copy(b.pos);
      bone.userData.rest = bone.position.clone();
      bone.userData.jiggle = b.jiggle;
    });
    const sm = new THREE.SkinnedMesh(t.geometry, material);
    sm.add(boneObjs[0]!);
    sm.updateMatrixWorld(true);
    sm.bind(new THREE.Skeleton(boneObjs));
    mesh = sm;
  } else {
    mesh = new THREE.Mesh(t.geometry, material);
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.robotPart = true;
  const meshes = [mesh];
  let shadowProxy: THREE.Mesh | null = null;
  if (low && low !== t) {
    let lm: THREE.Mesh;
    if (mesh instanceof THREE.SkinnedMesh) {
      const sl = new THREE.SkinnedMesh(low.geometry, material);
      sl.bind(mesh.skeleton, mesh.bindMatrix);
      lm = sl;
    } else lm = new THREE.Mesh(low.geometry, material);
    lm.castShadow = true;
    lm.receiveShadow = true;
    lm.userData.robotPart = true;
    lm.userData.lowLod = true;
    meshes.push(lm);
    // Detail levels: the robot model picks one by the robot's size on screen (setDetailFromView);
    // the renderer never switches them by distance.
    const lod = new THREE.LOD();
    lod.autoUpdate = false;
    lod.addLevel(mesh, 0);
    lod.addLevel(lm, lodSettings.distance, LOD_HYSTERESIS);
    lm.visible = false;
    if (far && far !== low) {
      let fm: THREE.Mesh;
      if (mesh instanceof THREE.SkinnedMesh) {
        const sf = new THREE.SkinnedMesh(far.geometry, material);
        sf.bind(mesh.skeleton, mesh.bindMatrix);
        fm = sf;
      } else fm = new THREE.Mesh(far.geometry, material);
      fm.castShadow = true;
      fm.receiveShadow = true;
      fm.userData.robotPart = true;
      fm.userData.lowLod = true;
      fm.userData.farLod = true;
      fm.visible = false;
      meshes.push(fm);
      lod.addLevel(fm, lodSettings.distance * 3, LOD_HYSTERESIS);
    }
    root.add(lod);
    // shadow proxy: the low geometry on the same skeleton, drawn only by the shadow camera
    let px: THREE.Mesh;
    if (mesh instanceof THREE.SkinnedMesh) {
      const sp = new THREE.SkinnedMesh(low.geometry, material);
      sp.bind(mesh.skeleton, mesh.bindMatrix);
      px = sp;
    } else px = new THREE.Mesh(low.geometry, material);
    px.castShadow = true;
    px.receiveShadow = false;
    px.layers.set(SHADOW_PROXY_LAYER);
    px.visible = false;
    px.userData.shadowProxy = true;
    px.name = 'shadowProxy';
    root.add(px);
    shadowProxy = px;
  } else root.add(mesh);
  for (const s of t.sockets) {
    const o = new THREE.Object3D();
    o.name = s.name;
    if (s.bone > 0) {
      const b = boneObjs[s.bone]!;
      o.position.copy(s.pos).sub(t.bones[s.bone]!.pos);
      b.add(o);
      // A root-level twin so `getObjectByName(socket).position` stays in part space.
      const twin = new THREE.Object3D();
      twin.name = `${s.name}_rest`;
      twin.position.copy(s.pos);
      root.add(twin);
    } else {
      o.position.copy(s.pos);
      root.add(o);
    }
  }
  return {
    root,
    mesh,
    meshes,
    shadowProxy,
    bones,
    bone(name) {
      const b = bones.get(name);
      if (!b) throw new Error(`no bone ${name}`);
      return b;
    },
    template: t,
  };
}

/** Spring-driven secondary motion for bones that declare `jiggle`. */
class Jiggler {
  private items: { bone: THREE.Bone; spec: JiggleSpec; prev: THREE.Vector3; vel: THREE.Vector3; ax: number; az: number; vx: number; vz: number; init: boolean }[] = [];
  constructor(bones: Iterable<THREE.Bone>) {
    for (const b of bones) {
      const spec = b.userData.jiggle as JiggleSpec | undefined;
      if (spec) this.items.push({ bone: b, spec, prev: new THREE.Vector3(), vel: new THREE.Vector3(), ax: 0, az: 0, vx: 0, vz: 0, init: false });
    }
  }
  get empty(): boolean {
    return this.items.length === 0;
  }
  update(dt: number): void {
    if (dt <= 0 || dt > 0.2) return;
    const w = new THREE.Vector3();
    const v = new THREE.Vector3();
    const acc = new THREE.Vector3();
    const qi = new THREE.Quaternion();
    for (const it of this.items) {
      const parent = it.bone.parent;
      if (!parent) continue;
      parent.getWorldPosition(w);
      if (!it.init) {
        it.prev.copy(w);
        it.init = true;
        continue;
      }
      v.copy(w).sub(it.prev).divideScalar(dt);
      acc.copy(v).sub(it.vel).divideScalar(dt);
      it.vel.copy(v);
      it.prev.copy(w);
      parent.getWorldQuaternion(qi).invert();
      acc.applyQuaternion(qi);
      // Accelerating along +z tips the tip backwards (rotation about x), etc.
      const s = it.spec;
      const tx = THREE.MathUtils.clamp(acc.z * s.gain, -s.max, s.max);
      const tz = THREE.MathUtils.clamp(-acc.x * s.gain, -s.max, s.max);
      it.vx += (-(it.ax - tx) * s.k - it.vx * s.damp) * dt;
      it.vz += (-(it.az - tz) * s.k - it.vz * s.damp) * dt;
      it.ax += it.vx * dt;
      it.az += it.vz * dt;
      it.bone.rotation.x = it.ax;
      it.bone.rotation.z = it.az;
    }
  }
}

/**
 * Define a part: geometry built once on first use, instanced per robot. `rig` runs per
 * instance and returns the per-frame animation.
 */
export function definePart(id: string, build: (k: Kit) => void, rig?: Rig): (colors: PartColors) => PartView {
  defs.set(id, { build, rig });
  templates.delete(id);
  return (colors) => {
    const t = templateFor(id)!;
    const lodOn = lodSettings.distance < 1e5;
    const inst = instantiate(t, colors, lodOn ? templateFor(id, true) : null, lodOn ? templateFor(id, 'far') : null);
    const view: PartView = { root: inst.root, meshes: inst.meshes };
    if (inst.shadowProxy) view.shadowProxy = inst.shadowProxy;
    if (inst.meshes.length > 1) view.levels = inst.meshes;
    const anim = rig?.({ ...inst, view }) ?? undefined;
    const jig = new Jiggler(inst.bones.values());
    if (anim || !jig.empty) {
      view.animate = (a) => {
        anim?.(a);
        if (!jig.empty) jig.update(a.dt);
      };
    }
    view.tris = t.tris;
    view.lowTris = templateFor(id, true)?.tris ?? t.tris;
    view.farTris = templateFor(id, 'far')?.tris ?? view.lowTris;
    return view;
  };
}

/** An empty marker object placed at a socket position. */
export function socket(name: string, pos: readonly [number, number, number] | readonly number[]): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(pos[0] ?? 0, pos[1] ?? 0, pos[2] ?? 0);
  return o;
}

/** Exponential approach helper for smooth animation. */
export function approach(cur: number, target: number, rate: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}
