// Shadow proxy: every static shadow caster under a root merged into ONE position-only mesh that
// only the shadow pass draws (it lives on SHADOW_LAYER, which the main camera never enables and
// the key light's shadow camera does). The originals stop casting. The shadow map then costs one
// draw call for all static scenery instead of one per material / object, and pieces smaller than
// `minSize` are left out (their shadows are invisible at battle distance).
//
// three.js renders a shadow map with the shadow camera's layers when they include any layer
// besides 0 (WebGLShadowMap), so robots and other layer-0 casters still cast as before.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const SHADOW_LAYER = 2;

/** Let a light's shadow map see the proxies (and keep layer 0 for everything else). */
export function enableShadowProxies(light: THREE.DirectionalLight | THREE.SpotLight): void {
  light.shadow.camera.layers.enable(0);
  light.shadow.camera.layers.enable(SHADOW_LAYER);
}

/** Can this mesh's shadow be drawn by a plain depth material? */
function plainCaster(o: THREE.Mesh): boolean {
  if (o instanceof THREE.InstancedMesh || o instanceof THREE.SkinnedMesh) return false;
  if (o.customDepthMaterial || o.customDistanceMaterial) return false;
  if (Array.isArray(o.material)) return false;
  // cut-out cloth (banners, flags): its rectangle is shadow enough at battle distance
  if (o.userData.shadowPlain === true) return true;
  const m = o.material;
  return !m.transparent && !(m.alphaTest > 0) && !(m as THREE.MeshStandardMaterial).alphaMap;
}

/**
 * Merge the static casters under `root` (not under `skip`) into one shadow-only mesh added to
 * `root`; returns it (null if nothing casts). Call after the subtree is built and placed.
 */
export function buildShadowProxy(root: THREE.Object3D, opts: { skip?: THREE.Object3D[]; minSize?: number; name?: string } = {}): THREE.Mesh | null {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const skip = new Set(opts.skip ?? []);
  const minSize = opts.minSize ?? 0;
  const parts: THREE.BufferGeometry[] = [];
  const size = new THREE.Vector3();
  const walk = (o: THREE.Object3D): void => {
    if (skip.has(o) || !o.visible) return;
    if (o instanceof THREE.Mesh && o.castShadow && plainCaster(o)) {
      const src = o.geometry as THREE.BufferGeometry;
      if (!src.boundingBox) src.computeBoundingBox();
      src.boundingBox!.getSize(size).multiply(o.getWorldScale(new THREE.Vector3()));
      o.castShadow = false;
      if (Math.max(size.x, size.y, size.z) >= minSize) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', src.getAttribute('position').clone());
        if (src.index) g.setIndex(src.index.clone());
        const flat = g.index ? g.toNonIndexed() : g;
        flat.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
        parts.push(flat);
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  if (!parts.length) return null;
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
  for (const p of parts) if (p !== merged) p.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ colorWrite: false }));
  mesh.name = opts.name ?? 'shadow-proxy';
  mesh.layers.set(SHADOW_LAYER);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  root.add(mesh);
  mesh.updateMatrix();
  mesh.updateMatrixWorld(true);
  return mesh;
}
