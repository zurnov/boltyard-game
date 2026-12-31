// One shadow caster per robot (shadow pass): a robot is ~10 part meshes, each its own draw call in
// every shadow map. Here the parts' meshes of one detail level are merged into ONE skinned mesh
// whose skeleton is made of the robot's own nodes: each skinned part's bones (with their bind
// inverses) and each rigid part mesh itself (as a one-bone "skeleton"). It follows every pose,
// pivot, recoil and leg animation of the real parts with no per-frame work beyond three's bone
// texture update, and costs one draw call per shadow map. Position-only, drawn by shadow cameras
// only (its layer is set by the robot model).

import * as THREE from 'three';

const shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/**
 * Merge `meshes` (parts of one robot, under `root`, at their current pose) into one skinned mesh
 * added to `root`. Null when there is nothing to merge.
 */
export function mergeRobotShadow(root: THREE.Object3D, meshes: THREE.Mesh[]): THREE.SkinnedMesh | null {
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
      inverses.push(inverse.clone());
    }
    return i;
  };
  let nv = 0;
  let ni = 0;
  for (const m of meshes) {
    const pos = m.geometry.getAttribute('position');
    if (!pos) continue;
    nv += pos.count;
    ni += m.geometry.index ? m.geometry.index.count : pos.count;
  }
  if (!nv) return null;
  const position = new Float32Array(nv * 3);
  const skinIndex = new Uint16Array(nv * 4);
  const skinWeight = new Float32Array(nv * 4);
  const index = new Uint32Array(ni);
  const v = new THREE.Vector3();
  const tmp = new THREE.Matrix4();
  let vo = 0;
  let io = 0;
  for (const m of meshes) {
    const g = m.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) continue;
    const sm = (m as THREE.SkinnedMesh).isSkinnedMesh ? (m as THREE.SkinnedMesh) : null;
    // skinned part: bind-space positions, its bones; rigid part: world positions, itself as the bone
    const toBind = sm ? sm.bindMatrix : m.matrixWorld;
    let map: number[] = [];
    if (sm) map = sm.skeleton.bones.map((b, i) => boneOf(b, sm.skeleton.boneInverses[i]!));
    else map = [boneOf(m, tmp.copy(m.matrixWorld).invert())];
    const si = sm ? (g.getAttribute('skinIndex') as THREE.BufferAttribute) : null;
    const sw = sm ? (g.getAttribute('skinWeight') as THREE.BufferAttribute) : null;
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k).applyMatrix4(toBind);
      const o = vo + k;
      position[o * 3] = v.x;
      position[o * 3 + 1] = v.y;
      position[o * 3 + 2] = v.z;
      if (si && sw) {
        for (let c = 0; c < 4; c++) {
          skinIndex[o * 4 + c] = map[si.getComponent(k, c)] ?? 0;
          skinWeight[o * 4 + c] = sw.getComponent(k, c);
        }
      } else {
        skinIndex[o * 4] = map[0]!;
        skinWeight[o * 4] = 1;
      }
    }
    if (g.index) for (let k = 0; k < g.index.count; k++) index[io++] = vo + g.index.getX(k);
    else for (let k = 0; k < pos.count; k++) index[io++] = vo + k;
    vo += pos.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.SkinnedMesh(geo, shadowOnly);
  mesh.name = 'robot-shadow';
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  // its bounds would have to follow the pose; a robot is small, culling it gains nothing
  mesh.frustumCulled = false;
  mesh.userData.shadowProxy = true;
  mesh.userData.mergedRobotShadow = true;
  root.add(mesh);
  mesh.updateMatrixWorld(true);
  // bind matrix identity: world = Σ w · bone.matrixWorld · inverse · position (attached mode)
  mesh.bind(new THREE.Skeleton(bones as THREE.Bone[], inverses), new THREE.Matrix4());
  return mesh;
}
