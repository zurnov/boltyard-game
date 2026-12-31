// World objects whose motion is a pure function of the world clock, animated in the vertex
// shader so every copy on the map merges into one mesh (one draw call) instead of a mesh per
// object updated from JavaScript: the bouncing tops and rising rings of jump pads.
// Each merged vertex carries its object's phase (aPhase) and, for rings, its centre (aCenter).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD_TIME } from './materials';

/** Merge geometries (made non-indexed), tagging each with float/vec3 attributes. */
export function mergeTagged(parts: { geo: THREE.BufferGeometry; phase: number; center?: THREE.Vector3; axis?: THREE.Vector3 }[]): THREE.BufferGeometry | null {
  if (!parts.length) return null;
  const vec = (g: THREE.BufferGeometry, name: string, v: THREE.Vector3): void => {
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([v.x, v.y, v.z], i * 3);
    g.setAttribute(name, new THREE.Float32BufferAttribute(c, 3));
  };
  const list = parts.map(({ geo, phase, center, axis }) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    const n = g.getAttribute('position').count;
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(new Float32Array(n).fill(phase), 1));
    if (center) vec(g, 'aCenter', center);
    if (axis) vec(g, 'aAxis', axis);
    return g;
  });
  // keep only the attributes every part has
  const names = Object.keys(list[0]!.attributes).filter((k) => list.every((g) => g.getAttribute(k)));
  for (const g of list) for (const k of Object.keys(g.attributes)) if (!names.includes(k)) g.deleteAttribute(k);
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  merged?.computeBoundingSphere();
  return merged;
}

const padTops = new WeakMap<THREE.Material, THREE.Material>();

/**
 * Jump-pad top: the plate kicks up 12 cm then settles, once every 1.25 s, offset by the pad's
 * phase (same curve the per-pad JavaScript used: entities.ts history).
 */
export function padTopMaterial(base: THREE.Material): THREE.Material {
  const hit = padTops.get(base);
  if (hit) return hit;
  const m = base.clone();
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        float t = fract(uTime * 0.8 + aPhase);
        float kick = t < 0.12 ? sin(t / 0.12 * PI) : 0.0;
        transformed.y += kick * 0.12 - (t > 0.12 ? 0.03 * sin(t * 6.0) * (1.0 - t) : 0.0);
      }`,
    );
  };
  m.customProgramCacheKey = () => `boltyard-padtop-${base.type}`;
  padTops.set(base, m);
  return m;
}

/**
 * Jump-pad rings: each rises 2.4 m from 0.3 m above the pad over 1.43 s, grows by 35 % and fades
 * out (additive), three per pad a third of a cycle apart.
 */
export function padRingMaterial(color: THREE.Color): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPhase;\nattribute vec3 aCenter;\nuniform float uTime;\nvarying float vRingA;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float u = fract(uTime * 0.7 + aPhase);
          transformed = aCenter + (transformed - aCenter) * (1.0 + u * 0.35);
          transformed.y += 0.3 + u * 2.4;
          vRingA = 0.55 * (1.0 - u);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vRingA;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vRingA;');
  };
  m.customProgramCacheKey = () => 'boltyard-padring';
  return m;
}

const spinners = new WeakMap<THREE.Material, THREE.Material>();

/**
 * Spinning parts (wall fans): each vertex turns about its part's hub (aCenter) and axis (aAxis)
 * at aPhase radians per second of world time.
 */
export function spinMaterial(base: THREE.Material): THREE.Material {
  const hit = spinners.get(base);
  if (hit) return hit;
  const m = base.clone();
  const rot = /* glsl */ `
    vec3 spinRot(vec3 v, vec3 k, float a) { return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - cos(a)); }`;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aPhase;\nattribute vec3 aCenter;\nattribute vec3 aAxis;\nuniform float uTime;\n${rot}`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = spinRot(objectNormal, aAxis, uTime * aPhase);')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = aCenter + spinRot(transformed - aCenter, aAxis, uTime * aPhase);');
  };
  m.customProgramCacheKey = () => `boltyard-spin-${base.type}`;
  spinners.set(base, m);
  return m;
}
