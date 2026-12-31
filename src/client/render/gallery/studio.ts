// Neutral studio lighting for the part gallery and the off-screen icon renderer only
// (battle and garage lighting belong to A2's Renderer / garage stage).

import * as THREE from 'three';

export function addStudioLights(scene: THREE.Scene, opts: { shadows?: boolean; span?: number } = {}): THREE.DirectionalLight {
  const span = opts.span ?? 12;
  scene.add(new THREE.HemisphereLight(0xc8dcf0, 0x6a5444, 1.35));
  const key = new THREE.DirectionalLight(0xfff0dc, 2.6);
  key.position.set(5, 9, 7);
  if (opts.shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -span;
    c.right = span;
    c.top = span;
    c.bottom = -span;
    c.near = 0.5;
    c.far = 60;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.03;
  }
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x9cc4ff, 1.1);
  rim.position.set(-6, 5, -8);
  scene.add(rim);
  return key;
}
