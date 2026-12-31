// One draw call per robot (main pass): the part meshes of one detail level merged into ONE skinned
// mesh drawn with the robot material's merged variant (materials/robotMaterial.ts, `merged`).
//
// Same idea as shadows/robotShadow.ts, but the vertices keep their part-local positions and normals:
// each part's bones get bind inverses that include the part's own bind matrix, and a rigid part's
// mesh is its own one-bone "skeleton" with an identity inverse. So the object-space patterns the
// robot shader draws (brush texture, hazard stripes, chips) land exactly where they do on the part
// meshes, and every pose, pivot, recoil, wheel and leg animation follows with no per-frame work
// beyond one bone texture per robot.
//
// Per vertex the module's paint and damage level ride in `aPaintDmg` (rgb linear paint, w damage),
// so one material (per team) serves every robot. A lost module is dropped from the draw by moving
// its triangles past the draw range (no new buffers); a damage change rewrites its w values.

import * as THREE from 'three';

export interface MergedPart {
  mesh: THREE.Mesh;
  /** Module the part belongs to (visibility, damage). */
  slot: string;
  paint: THREE.Color;
}

export interface MergedDraw {
  readonly mesh: THREE.SkinnedMesh;
  setSlotVisible(slot: string, visible: boolean): void;
  setSlotDamage(slot: string, level: number): void;
  dispose(): void;
}

const ATTRS: [string, number][] = [
  ['normal', 3],
  ['uv', 2],
  ['color', 3],
  ['aMat', 4],
  ['aAux', 4],
  ['aEdge', 1],
];

/**
 * Merge `parts` (meshes of one robot under `root`, at any pose) into one skinned mesh added to
 * `root`, drawn with `material`. `bounds`: the robot's culling sphere in root space.
 */
export function mergeRobotDraw(root: THREE.Object3D, parts: MergedPart[], material: THREE.Material, bounds: THREE.Sphere): MergedDraw | null {
  root.updateMatrixWorld(true);
  const bones: THREE.Object3D[] = [];
  const inverses: THREE.Matrix4[] = [];
  const boneAt = new Map<THREE.Object3D, number>();
  const boneOf = (o: THREE.Object3D, inverse: THREE.Matrix4): number => {
    let i = boneAt.get(o);
    if (i === undefined) {
      i = bones.length;
      boneAt.set(o, i);
      bones.push(o);
      inverses.push(inverse);
    }
    return i;
  };
  let nv = 0;
  let ni = 0;
  for (const { mesh } of parts) {
    const pos = mesh.geometry.getAttribute('position');
    nv += pos.count;
    ni += mesh.geometry.index ? mesh.geometry.index.count : pos.count;
  }
  if (!nv) return null;
  const out: Record<string, Float32Array> = { position: new Float32Array(nv * 3), aPaintDmg: new Float32Array(nv * 4) };
  for (const [name, size] of ATTRS) out[name] = new Float32Array(nv * size);
  const skinIndex = new Uint16Array(nv * 4);
  const skinWeight = new Float32Array(nv * 4);
  const index = new Uint32Array(ni);
  /** Per part: its vertex range and index range in the merged buffers. */
  const ranges: { slot: string; v0: number; vn: number; i0: number; in: number }[] = [];
  let vo = 0;
  let io = 0;
  for (const { mesh, slot, paint } of parts) {
    const g = mesh.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const sm = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
    let map: number[];
    if (sm) map = sm.skeleton.bones.map((b, i) => boneOf(b, sm.skeleton.boneInverses[i]!.clone().multiply(sm.bindMatrix)));
    else map = [boneOf(mesh, new THREE.Matrix4())];
    out.position!.set(pos.array as Float32Array, vo * 3);
    for (const [name, size] of ATTRS) {
      const a = g.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (a) out[name]!.set(a.array as Float32Array, vo * size);
    }
    const si = sm ? (g.getAttribute('skinIndex') as THREE.BufferAttribute) : null;
    const sw = sm ? (g.getAttribute('skinWeight') as THREE.BufferAttribute) : null;
    const pd = out.aPaintDmg!;
    for (let k = 0; k < pos.count; k++) {
      const o = vo + k;
      if (si && sw) {
        for (let c = 0; c < 4; c++) {
          skinIndex[o * 4 + c] = map[si.getComponent(k, c)] ?? 0;
          skinWeight[o * 4 + c] = sw.getComponent(k, c);
        }
      } else {
        skinIndex[o * 4] = map[0]!;
        skinWeight[o * 4] = 1;
      }
      pd[o * 4] = paint.r;
      pd[o * 4 + 1] = paint.g;
      pd[o * 4 + 2] = paint.b;
    }
    // A mirrored part (scale −1) is drawn by three with flipped front faces; merged, its triangles
    // are wound the other way instead.
    const flip = (sm ?? mesh).matrixWorld.determinant() < 0;
    const i0 = io;
    const n = g.index ? g.index.count : pos.count;
    for (let k = 0; k < n; k += 3) {
      const a = g.index ? g.index.getX(k) : k;
      const b = g.index ? g.index.getX(k + 1) : k + 1;
      const c = g.index ? g.index.getX(k + 2) : k + 2;
      index[io++] = vo + a;
      index[io++] = vo + (flip ? c : b);
      index[io++] = vo + (flip ? b : c);
    }
    ranges.push({ slot, v0: vo, vn: pos.count, i0, in: n });
    vo += pos.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(out.position!, 3));
  for (const [name, size] of ATTRS) geo.setAttribute(name, new THREE.BufferAttribute(out[name]!, size));
  const paintDmg = new THREE.BufferAttribute(out.aPaintDmg!, 4);
  geo.setAttribute('aPaintDmg', paintDmg);
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  const indexAttr = new THREE.BufferAttribute(index.slice(), 1);
  geo.setIndex(indexAttr);
  geo.boundingSphere = bounds.clone();
  geo.boundingBox = bounds.getBoundingBox(new THREE.Box3());
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.name = 'robot-merged';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.robotPart = true;
  mesh.userData.mergedRobot = true;
  // culling sphere: the whole robot in root space (its parts swing inside it)
  mesh.boundingSphere = bounds.clone();
  mesh.boundingBox = geo.boundingBox.clone();
  root.add(mesh);
  mesh.updateMatrixWorld(true);
  // bind matrix identity: world = Σ w · bone.matrixWorld · inverse · position (attached mode)
  mesh.bind(new THREE.Skeleton(bones as THREE.Bone[], inverses), new THREE.Matrix4());

  const hidden = new Set<string>();
  const rebuildIndex = (): void => {
    // shown parts first, the drawn range ends where the hidden ones begin
    const dst = indexAttr.array as Uint32Array;
    let o = 0;
    for (const r of ranges) if (!hidden.has(r.slot)) dst.set(index.subarray(r.i0, r.i0 + r.in), (o += r.in) - r.in);
    const shown = o;
    for (const r of ranges) if (hidden.has(r.slot)) dst.set(index.subarray(r.i0, r.i0 + r.in), (o += r.in) - r.in);
    indexAttr.needsUpdate = true;
    geo.setDrawRange(0, shown);
  };
  return {
    mesh,
    setSlotVisible(slot, visible) {
      if (hidden.has(slot) === !visible) return;
      if (visible) hidden.delete(slot);
      else hidden.add(slot);
      rebuildIndex();
    },
    setSlotDamage(slot, level) {
      const pd = paintDmg.array as Float32Array;
      let changed = false;
      for (const r of ranges) {
        if (r.slot !== slot) continue;
        for (let k = r.v0; k < r.v0 + r.vn; k++) pd[k * 4 + 3] = level;
        changed = true;
      }
      if (changed) paintDmg.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mesh.skeleton.dispose();
    },
  };
}
