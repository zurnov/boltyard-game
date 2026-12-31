// Static glow sprites (lamp halos) merged into one camera-facing mesh: a THREE.Sprite is a draw
// call each, and the dressing places dozens of identical-looking halos. Each sprite becomes a
// quad whose corners are pushed out in view space by the vertex shader (the sprite look: same
// size in metres, always facing the camera, additive, fogged), coloured by its colour × opacity.

import * as THREE from 'three';

let mat: THREE.MeshBasicMaterial | null = null;

function billboardMaterial(map: THREE.Texture): THREE.MeshBasicMaterial {
  if (mat && mat.map === map) return mat;
  const m = new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aCenter;').replace(
      '#include <project_vertex>',
      `vec4 mvPosition = viewMatrix * vec4(aCenter, 1.0);
      mvPosition.xy += position.xy;
      gl_Position = projectionMatrix * mvPosition;`,
    );
  };
  m.customProgramCacheKey = () => 'boltyard-billboard';
  mat = m;
  return m;
}

/**
 * Replace the static additive sprites directly under `root` (not `skip`ped, all sharing one
 * texture) by one billboard mesh added to `root`. Returns how many were merged.
 */
export function mergeSprites(root: THREE.Object3D, skip: (s: THREE.Sprite) => boolean = () => false): number {
  root.updateMatrixWorld(true);
  const sprites = root.children.filter(
    (o): o is THREE.Sprite => o instanceof THREE.Sprite && o.material.blending === THREE.AdditiveBlending && !!o.material.map && o.material.rotation === 0 && !skip(o),
  );
  const map = sprites[0]?.material.map;
  const list = sprites.filter((s) => s.material.map === map);
  if (list.length < 2 || !map) return 0;
  const n = list.length * 6;
  const pos = new Float32Array(n * 3);
  const center = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const col = new Float32Array(n * 3);
  const corners = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5];
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  list.forEach((s, i) => {
    s.getWorldPosition(p);
    s.getWorldScale(sc);
    const c = s.material.color;
    const a = s.material.opacity;
    for (let k = 0; k < 6; k++) {
      const v = i * 6 + k;
      pos.set([corners[k * 2]! * sc.x, corners[k * 2 + 1]! * sc.y, 0], v * 3);
      center.set([p.x, p.y, p.z], v * 3);
      uv.set([corners[k * 2]! + 0.5, corners[k * 2 + 1]! + 0.5], v * 2);
      col.set([c.r * a, c.g * a, c.b * a], v * 3);
    }
    root.remove(s);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCenter', new THREE.BufferAttribute(center, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(g, billboardMaterial(map));
  mesh.name = 'halos';
  mesh.frustumCulled = false; // positions are offsets; the centres span the map
  mesh.renderOrder = 3;
  mesh.matrixAutoUpdate = false;
  root.add(mesh);
  return list.length;
}
