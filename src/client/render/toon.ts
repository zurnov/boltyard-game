// Toon shading: MeshToonMaterial with a 4-step gradient map, plus inverted-hull outlines.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

let gradient: THREE.DataTexture | null = null;

export function gradientMap(): THREE.DataTexture {
  if (gradient) return gradient;
  const steps = [70, 140, 205, 255];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  gradient = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.generateMipmaps = false;
  gradient.needsUpdate = true;
  return gradient;
}

const toonCache = new Map<string, THREE.MeshToonMaterial>();

/** Shared toon material per colour (+ optional emissive). */
export function toonMaterial(color: THREE.ColorRepresentation, emissive?: THREE.ColorRepresentation, emissiveIntensity = 1): THREE.MeshToonMaterial {
  const c = new THREE.Color(color);
  const e = emissive !== undefined ? new THREE.Color(emissive) : null;
  const key = `${c.getHexString()}|${e ? e.getHexString() : ''}|${emissiveIntensity}`;
  let m = toonCache.get(key);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color: c, gradientMap: gradientMap() });
    if (e) {
      m.emissive = e;
      m.emissiveIntensity = emissiveIntensity;
    }
    toonCache.set(key, m);
  }
  return m;
}

const outlineCache = new Map<string, THREE.ShaderMaterial>();

/** Back-face hull material extruded along smoothed normals (world-ish units). */
export function outlineMaterial(thickness = 0.035, color: THREE.ColorRepresentation = 0x15171c): THREE.ShaderMaterial {
  const key = `${thickness}|${new THREE.Color(color).getHexString()}`;
  let m = outlineCache.get(key);
  if (!m) {
    m = new THREE.ShaderMaterial({
      uniforms: { thickness: { value: thickness }, color: { value: new THREE.Color(color) } },
      vertexShader: /* glsl */ `
        uniform float thickness;
        void main() {
          vec3 p = position + normal * thickness;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        void main() { gl_FragColor = vec4(color, 1.0); }`,
      side: THREE.BackSide,
    });
    outlineCache.set(key, m);
  }
  return m;
}

/** Geometry with merged vertices and smooth normals, so the extruded hull has no gaps. */
export function outlineGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const clean = new THREE.BufferGeometry();
  clean.setAttribute('position', pos.clone());
  if (g.index) clean.setIndex(g.index.clone());
  const merged = mergeVertices(clean, 1e-3);
  merged.computeVertexNormals();
  return merged;
}

/** Adds an outline child mesh to `mesh` and returns it. */
export function addOutline(mesh: THREE.Mesh, thickness = 0.035): THREE.Mesh {
  const o = new THREE.Mesh(outlineGeometry(mesh.geometry), outlineMaterial(thickness));
  o.castShadow = false;
  o.receiveShadow = false;
  o.name = 'outline';
  o.userData.isOutline = true;
  mesh.add(o);
  return o;
}
