// Every pick-up spot on the map in three draw calls per material instead of a few meshes and a
// sprite per spot: the pedestal glow rings, the floating items and their halos are each one
// merged mesh, animated in the vertex shader from the world clock (spin, bob, the spawn pop,
// the ring pulse). A spot's look changes (taken / respawned / another kind) only rewrite its
// vertex attributes (rings) or rebuild the merged items (rare: a few times a minute).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD_TIME } from './materials';
import { buildPickupItem, PICKUP_LOOK } from './objects';
import { glowTexture } from './textures';

const ITEM_Y = 1.15;

/** GLSL: item placement for a vertex of a spot (centre aCenter, index aPhase, spawn time aSpawn). */
const ITEM_VERTEX = /* glsl */ `
  float pkS = clamp((uTime - aSpawn) * 2.5, 0.0, 1.0);
  float pkPop = pkS < 1.0 ? 1.0 - pow(1.0 - pkS, 3.0) * cos(pkS * 9.0) : 1.0;
  float pkScale = max(0.01, pkPop) * 1.3;
  vec3 pkC = aCenter + vec3(0.0, ${ITEM_Y.toFixed(2)} + sin(uTime * 2.2 + aPhase) * 0.16, 0.0);
  // never fill the lens: an item right in front of the camera collapses
  if (distance(cameraPosition, aCenter + vec3(0.0, ${ITEM_Y.toFixed(2)}, 0.0)) < 2.0) pkScale = 0.0;
`;

function itemPatch(shader: THREE.WebGLProgramParametersWithUniforms, normals = true): void {
  shader.uniforms.uTime = WORLD_TIME;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aCenter;\nattribute float aPhase;\nattribute float aSpawn;\nuniform float uTime;');
  if (normals)
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      {
        float pkA = uTime * 1.6 + aPhase;
        objectNormal = vec3(cos(pkA) * objectNormal.x + sin(pkA) * objectNormal.z, objectNormal.y, -sin(pkA) * objectNormal.x + cos(pkA) * objectNormal.z);
      }`,
    );
  shader.vertexShader = shader.vertexShader.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    {
      ${ITEM_VERTEX}
      float pkA = uTime * 1.6 + aPhase;
      // vertices are stored at the item's rest pose in world space (passes that ignore this
      // patch, like the AO normal pass, still draw the item in its place)
      vec3 q = (transformed - aCenter - vec3(0.0, ${ITEM_Y.toFixed(2)}, 0.0)) / 1.3 * pkScale;
      transformed = pkC + vec3(cos(pkA) * q.x + sin(pkA) * q.z, q.y, -sin(pkA) * q.x + cos(pkA) * q.z);
    }`,
  );
}

let itemMat: THREE.MeshStandardMaterial | null = null;
/**
 * The one material of every item: paint colour and self-glow per vertex (`color`, `aEmit`), so
 * all kinds draw in one call (the per-kind paint materials differed only in those and roughness).
 */
function itemMaterial(): THREE.MeshStandardMaterial {
  if (itemMat) return itemMat;
  itemMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0, vertexColors: true });
  itemMat.onBeforeCompile = (shader) => {
    itemPatch(shader, true);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aEmit;\nvarying vec3 vEmit;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmit = aEmit;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vEmit;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vEmit;');
  };
  itemMat.customProgramCacheKey = () => 'boltyard-pickup-item';
  return itemMat;
}

/** One kind's item, as geometry per material in item-local space (built once per kind). */
const kindParts = new Map<string, { mats: { mat: THREE.Material; geo: THREE.BufferGeometry }[]; glow: THREE.Color }>();
function partsOf(kind: string): { mats: { mat: THREE.Material; geo: THREE.BufferGeometry }[]; glow: THREE.Color } {
  let hit = kindParts.get(kind);
  if (hit) return hit;
  const g = buildPickupItem(kind);
  g.updateMatrixWorld(true);
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    const geo = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
    const flat = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(flat.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) flat.deleteAttribute(k);
    // bake the paint into the vertices: colour × material colour, emissive × intensity
    const pm = o.material as THREE.MeshStandardMaterial;
    const n = flat.getAttribute('position').count;
    const src = flat.getAttribute('color') as THREE.BufferAttribute | undefined;
    const col = new Float32Array(n * 3);
    const emit = new Float32Array(n * 3);
    const e = pm.emissive ? pm.emissive.clone().multiplyScalar(pm.emissiveIntensity ?? 1) : new THREE.Color(0, 0, 0);
    for (let v = 0; v < n; v++) {
      const k = src ? [src.getX(v), src.getY(v), src.getZ(v)] : [1, 1, 1];
      col.set([k[0]! * pm.color.r, k[1]! * pm.color.g, k[2]! * pm.color.b], v * 3);
      emit.set([e.r, e.g, e.b], v * 3);
    }
    flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
    flat.setAttribute('aEmit', new THREE.BufferAttribute(emit, 3));
    const key = itemMaterial();
    by.set(key, [...(by.get(key) ?? []), flat]);
  });
  const mats = [...by].map(([mat, list]) => ({ mat, geo: list.length === 1 ? list[0]! : mergeGeometries(list, false)! }));
  const look = PICKUP_LOOK[kind] ?? { color: '#ffffff', glow: '#ffffff' };
  hit = { mats, glow: new THREE.Color(look.glow) };
  kindParts.set(kind, hit);
  return hit;
}

interface Spot {
  pos: THREE.Vector3;
  kind: string | null;
  spawn: number;
}

export class PickupField {
  readonly root = new THREE.Group();
  private readonly spots: Spot[];
  private readonly rings: THREE.Mesh;
  private readonly ringVerts: number;
  private items: THREE.Mesh[] = [];
  private halos: THREE.Mesh | null = null;
  private dirty = false;

  constructor(positions: readonly (readonly [number, number, number])[]) {
    this.root.name = 'pickups';
    this.spots = positions.map((p) => ({ pos: new THREE.Vector3(p[0], p[1], p[2]), kind: null, spawn: 0 }));
    // pedestal rings: one mesh, colour and state per vertex (pulse in the shader)
    const ring = new THREE.RingGeometry(0.88, 1.12, 40).toNonIndexed();
    ring.rotateX(-Math.PI / 2);
    this.ringVerts = ring.getAttribute('position').count;
    const n = this.ringVerts * this.spots.length;
    const pos = new Float32Array(n * 3);
    const center = new Float32Array(n * 3);
    const phase = new Float32Array(n);
    const rp = ring.getAttribute('position') as THREE.BufferAttribute;
    this.spots.forEach((s, i) => {
      for (let v = 0; v < this.ringVerts; v++) {
        const k = i * this.ringVerts + v;
        pos.set([rp.getX(v) + s.pos.x, rp.getY(v) + s.pos.y + 0.03, rp.getZ(v) + s.pos.z], k * 3);
        center.set([s.pos.x, s.pos.y, s.pos.z], k * 3);
        phase[k] = i;
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCenter', new THREE.BufferAttribute(center, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aActive', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.computeBoundingSphere();
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = WORLD_TIME;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aCenter;\nattribute float aPhase;\nattribute float aActive;\nuniform float uTime;\nvarying float vPkA;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            float w = sin(uTime * 4.0 + aPhase);
            transformed = aCenter + (transformed - aCenter) * (1.0 + 0.06 * w * aActive);
            vPkA = aActive > 0.5 ? 0.45 + 0.25 * w : 0.15 + 0.1 * sin(uTime * 1.5 + aPhase);
          }`,
        );
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vPkA;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vPkA;');
    };
    m.customProgramCacheKey = () => 'boltyard-pickup-ring';
    this.rings = new THREE.Mesh(g, m);
    this.rings.name = 'pickup-rings';
    this.rings.matrixAutoUpdate = false;
    this.root.add(this.rings);
    for (let i = 0; i < this.spots.length; i++) this.paintRing(i);
  }

  /** Sim state of spot `i` (call every frame; only changes do work). */
  set(i: number, kind: string | null, time: number): void {
    const s = this.spots[i];
    if (!s || s.kind === kind) return;
    s.kind = kind;
    s.spawn = time;
    this.paintRing(i);
    this.dirty = true;
  }

  /** Rebuild the merged items if a spot changed this frame. */
  update(): void {
    if (!this.dirty) return;
    this.dirty = false;
    for (const m of this.items) {
      this.root.remove(m);
      m.geometry.dispose();
    }
    this.items = [];
    if (this.halos) {
      this.root.remove(this.halos);
      this.halos.geometry.dispose();
      this.halos = null;
    }
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const halos: THREE.BufferGeometry[] = [];
    this.spots.forEach((s, i) => {
      if (!s.kind) return;
      const parts = partsOf(s.kind);
      for (const { mat, geo } of parts.mats) byMat.set(mat, [...(byMat.get(mat) ?? []), tag(geo, s, i)]);
      halos.push(tag(haloQuad(parts.glow), s, i));
    });
    for (const [mat, list] of byMat) {
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'pickup-items';
      // floating items cast no shadow (their halo and ring mark the spot)
      mesh.castShadow = false;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.items.push(mesh);
      this.root.add(mesh);
    }
    if (halos.length) {
      const geo = mergeGeometries(halos, false)!;
      for (const g of halos) g.dispose();
      this.halos = new THREE.Mesh(geo, haloMaterial());
      this.halos.name = 'pickup-halos';
      this.halos.frustumCulled = false;
      this.halos.matrixAutoUpdate = false;
      this.halos.renderOrder = 3;
      this.root.add(this.halos);
    }
  }

  private paintRing(i: number): void {
    const s = this.spots[i]!;
    const look = s.kind ? PICKUP_LOOK[s.kind] : null;
    const c = new THREE.Color(look ? look.glow : '#6a6f78').multiplyScalar(look ? 1.6 : 0.6);
    const col = this.rings.geometry.getAttribute('color') as THREE.BufferAttribute;
    const act = this.rings.geometry.getAttribute('aActive') as THREE.BufferAttribute;
    for (let v = 0; v < this.ringVerts; v++) {
      const k = i * this.ringVerts + v;
      col.setXYZ(k, c.r, c.g, c.b);
      act.setX(k, s.kind ? 1 : 0);
    }
    col.needsUpdate = true;
    act.needsUpdate = true;
  }

  dispose(): void {
    this.rings.geometry.dispose();
    for (const m of this.items) m.geometry.dispose();
    this.halos?.geometry.dispose();
  }
}

/** Copy of an item-local geometry tagged with its spot (centre, index, spawn time). */
function tag(geo: THREE.BufferGeometry, s: Spot, i: number): THREE.BufferGeometry {
  const g = geo.clone();
  const n = g.getAttribute('position').count;
  // rest pose in world space (see ITEM_VERTEX users); halo quads keep their corner offsets
  if (g.getAttribute('aEmit')) g.scale(1.3, 1.3, 1.3).translate(s.pos.x, s.pos.y + ITEM_Y, s.pos.z);
  const c = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) c.set([s.pos.x, s.pos.y, s.pos.z], v * 3);
  g.setAttribute('aCenter', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(n).fill(i), 1));
  g.setAttribute('aSpawn', new THREE.BufferAttribute(new Float32Array(n).fill(s.spawn), 1));
  if (!g.getAttribute('color')) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

/** Camera-facing halo quad (corners in `normal.xy`, glow colour × opacity in `color`). */
function haloQuad(glow: THREE.Color): THREE.BufferGeometry {
  const corners = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(18), 3));
  const nrm = new Float32Array(18);
  const uv = new Float32Array(12);
  for (let k = 0; k < 6; k++) {
    nrm.set([corners[k * 2]!, corners[k * 2 + 1]!, 0], k * 3);
    uv.set([(corners[k * 2]! + 1) / 2, (corners[k * 2 + 1]! + 1) / 2], k * 2);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const col = new Float32Array(18);
  for (let k = 0; k < 6; k++) col.set([glow.r * 0.55, glow.g * 0.55, glow.b * 0.55], k * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

let haloMat: THREE.MeshBasicMaterial | null = null;
/** Additive glow billboard, 2.2 m across at full scale (the old per-spot sprite). */
function haloMaterial(): THREE.MeshBasicMaterial {
  if (haloMat) return haloMat;
  haloMat = new THREE.MeshBasicMaterial({ map: glowTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
  haloMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aCenter;\nattribute float aPhase;\nattribute float aSpawn;\nuniform float uTime;')
      .replace(
        '#include <project_vertex>',
        `${ITEM_VERTEX}
        // the old sprite was a child of the item: 2.2 m × the item's scale
        vec4 mvPosition = viewMatrix * vec4(pkC, 1.0);
        mvPosition.xy += normal.xy * 1.1 * pkScale;
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  haloMat.customProgramCacheKey = () => 'boltyard-pickup-halo';
  return haloMat;
}
