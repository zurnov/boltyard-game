// GPU particle layer: one InstancedMesh of camera-facing quads in a ring buffer. Each
// particle is written once at spawn (position, velocity, colours, life, size, shape) and
// animated entirely in the vertex shader (ballistic motion with drag and gravity), so the
// CPU cost per frame is only the uploads of newly spawned particles.
//
// Shapes (fragment shader):
//   PUFF   toon-shaded puffy ball (smoke, fire, dust) — lumpy edge, 3 light bands, rim
//   SPARK  velocity-stretched glowing streak
//   STAR   star-burst flash (muzzle flashes, impacts)
//   RING   hollow expanding ring (billboard)
//   GLOW   soft round glow
//   FLAKE  small tumbling chip (debris specks, splinters, droplets)

import * as THREE from 'three';

export const PUFF = 0;
export const SPARK = 1;
export const STAR = 2;
export const RING = 3;
export const GLOW = 4;
export const FLAKE = 5;

export interface ParticleSpec {
  pos: THREE.Vector3 | readonly [number, number, number];
  vel?: THREE.Vector3 | readonly [number, number, number];
  /** Start colour (linear-ish sRGB components; >1 glows under bloom). */
  c0: THREE.Color;
  /** End colour. Defaults to c0. */
  c1?: THREE.Color;
  /** Opacity multiplier. */
  alpha?: number;
  life: number;
  size0: number;
  size1?: number;
  shape: number;
  drag?: number;
  /** Downward acceleration (m/s²); negative rises (smoke, embers). */
  gravity?: number;
  /** Initial rotation (radians); spin is derived from it. */
  rot?: number;
  /** Delay before the particle appears (s). */
  delay?: number;
  /** Floor height under the particle: puffs fade out as they near it (soft-particle substitute). */
  floor?: number;
}

const VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aVel;
  attribute vec4 aC0;
  attribute vec3 aC1;
  attribute vec4 aP;   // birth, life, size0, size1
  attribute vec4 aQ;   // shape, drag, gravity, rot
  attribute float aF;  // floor height for soft fade (very low = none)
  uniform float uTime;
  uniform float uPix;
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vK;
  varying float vShape;
  varying float vSeed;
  varying float vStretch;
  varying float vSoft;
  void main() {
    float t = uTime - aP.x;
    float k = t / aP.y;
    vUv = position.xy * 2.0;
    vShape = aQ.x;
    vSeed = aQ.w;
    if (k < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float drag = aQ.y;
    float fall = drag > 0.001 ? (1.0 - exp(-drag * t)) / drag : t;
    vec3 p = aPos + aVel * fall;
    p.y -= 0.5 * aQ.z * t * t;
    float ke = 1.0 - (1.0 - k) * (1.0 - k);
    float size = mix(aP.z, aP.w, aQ.x < 0.5 ? ke : k);
    vK = k;
    vCol = vec4(mix(aC0.rgb, aC1, k), aC0.a);
    vec4 mv = viewMatrix * vec4(p, 1.0);
    // soft fade: near the floor (no depth texture needed) and right in front of the camera,
    // so smoke never reads as a cut-out against the ground or hides the player's robot
    float floorFade = clamp((p.y - aF) / max(size * 0.45, 0.05), 0.0, 1.0);
    float nearFade = mix(0.22, 1.0, smoothstep(1.5, 7.0, -mv.z));
    vSoft = aQ.x < 0.5 ? floorFade * nearFade : (aQ.x > 3.5 && aQ.x < 4.5 ? nearFade : 1.0);
    vec2 corner = position.xy * size;
    vStretch = 1.0;
    if (aQ.x > 0.5 && aQ.x < 1.5) {
      // spark: stretch along the current screen-space velocity
      vec3 v = aVel * exp(-drag * t) - vec3(0.0, aQ.z * t, 0.0);
      vec3 vv = (viewMatrix * vec4(v, 0.0)).xyz;
      vec2 d = vv.xy;
      float sp = length(d);
      vec2 dir = sp > 1e-4 ? d / sp : vec2(1.0, 0.0);
      float len = size * (1.5 + min(sp * 0.12, 8.0));
      corner = dir * position.y * len * 2.0 + vec2(-dir.y, dir.x) * position.x * size;
      vStretch = len / max(size, 1e-4);
    } else {
      float a = aQ.w + t * (aQ.x > 4.5 ? 9.0 : (aQ.x < 0.5 ? 0.6 : 0.0)) * (fract(aQ.w * 7.13) > 0.5 ? 1.0 : -1.0);
      float c = cos(a), s = sin(a);
      corner = mat2(c, s, -s, c) * corner;
    }
    mv.xy += corner;
    // pull soft shapes toward the camera so they do not slice through floors and walls
    if (aQ.x < 0.5 || (aQ.x > 3.5 && aQ.x < 4.5) || (aQ.x > 1.5 && aQ.x < 2.5)) mv.xyz += normalize(-mv.xyz) * min(size * 0.6, max(0.0, -mv.z - 0.5));
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vK;
  varying float vShape;
  varying float vSeed;
  varying float vStretch;
  varying float vSoft;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec2 uv = vUv;
    float d = length(uv);
    float a = 0.0;
    vec3 col = vCol.rgb;
    float k = vK;
    if (vShape < 0.5) {
      // PUFF: lumpy sphere with banded toon lighting
      float ang = atan(uv.y, uv.x);
      float lump = 0.055 * sin(ang * 3.0 + vSeed * 6.0) + 0.035 * sin(ang * 5.0 - vSeed * 11.0) + 0.02 * sin(ang * 8.0 + vSeed * 3.0);
      float r = 0.88 + lump * (0.7 + k);
      if (d > r) discard;
      vec3 n = normalize(vec3(uv / r, sqrt(max(0.0, 1.0 - d * d / (r * r)))));
      float l = dot(n, normalize(vec3(-0.45, 0.65, 0.62)));
      float band = l > 0.55 ? 1.0 : (l > 0.05 ? 0.72 : 0.5);
      float rim = smoothstep(0.65, 1.0, d / r) * 0.18;
      col = col * band + rim * col;
      a = 1.0 - smoothstep(r - 0.3, r, d);
      a *= 1.0 - smoothstep(0.55, 1.0, k);
    } else if (vShape < 1.5) {
      // SPARK
      float w = abs(uv.x);
      float along = uv.y;
      float body = (1.0 - smoothstep(0.35, 1.0, w)) * (1.0 - smoothstep(0.6, 1.0, abs(along)));
      a = body * (1.0 - k * k);
      col = mix(col, vec3(1.0, 0.98, 0.9) * max(col.r, max(col.g, col.b)), (1.0 - smoothstep(0.0, 0.5, w)) * 0.6);
    } else if (vShape < 2.5) {
      // STAR burst
      float ang = atan(uv.y, uv.x) + vSeed;
      float n = 5.0 + floor(fract(vSeed * 3.7) * 3.0);
      float spikes = 0.32 + 0.68 * pow(abs(cos(ang * n * 0.5)), 6.0);
      float edge = spikes * (1.0 - k * 0.3);
      if (d > edge) discard;
      float core = 1.0 - smoothstep(0.0, 0.42, d);
      col = mix(col, vec3(1.0, 0.98, 0.88) * 1.6, core);
      a = (1.0 - smoothstep(edge * 0.75, edge, d)) * (1.0 - smoothstep(0.4, 1.0, k));
    } else if (vShape < 3.5) {
      // RING
      float w = 0.16 * (1.0 - k) + 0.04;
      a = 1.0 - smoothstep(w * 0.4, w, abs(d - 0.8));
      a *= 1.0 - k;
    } else if (vShape < 4.5) {
      // GLOW
      a = pow(max(0.0, 1.0 - d), 2.2) * (1.0 - k);
    } else {
      // FLAKE: chunky chip with a lit face
      vec2 q = abs(uv);
      float sh = max(q.x * 1.25, q.y) + 0.25 * (q.x + q.y);
      if (sh > 0.9) discard;
      col *= uv.y > 0.0 ? 1.15 : 0.7;
      a = 1.0 - smoothstep(0.7, 1.0, k);
    }
    a *= vCol.a * vSoft;
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }
`;

const ZERO = [0, 0, 0] as const;
function writeVec(arr: Float32Array, o: number, v: THREE.Vector3 | readonly [number, number, number]): void {
  if (v instanceof THREE.Vector3) {
    arr[o] = v.x;
    arr[o + 1] = v.y;
    arr[o + 2] = v.z;
  } else {
    arr[o] = v[0];
    arr[o + 1] = v[1];
    arr[o + 2] = v[2];
  }
}

export class ParticleLayer {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  private head = 0;
  private dirtyMin = Infinity;
  private dirtyMax = -1;
  private wrapped = false;
  /** Slots ever written (the draw covers only these; all once the ring has wrapped). */
  private used = 0;
  private readonly attrs: Record<string, THREE.InstancedBufferAttribute>;
  private readonly mat: THREE.ShaderMaterial;

  constructor(capacity: number, additive: boolean) {
    this.capacity = capacity;
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    const mk = (n: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.attrs = { aPos: mk(3), aVel: mk(3), aC0: mk(4), aC1: mk(3), aP: mk(4), aQ: mk(4), aF: mk(1) };
    // Mark every slot dead (birth far in the past).
    const p = this.attrs.aP!.array as Float32Array;
    for (let i = 0; i < capacity; i++) {
      p[i * 4] = -1e6;
      p[i * 4 + 1] = 1;
    }
    for (const [k, a] of Object.entries(this.attrs)) geo.setAttribute(k, a);
    // no instances until the first spawn, then up to the high-water mark (flush); the mesh stays
    // visible so its shader still compiles on the first frame, not at the first shot
    geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uPix: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 12 : 10;
  }

  get time(): number {
    return this.mat.uniforms.uTime!.value as number;
  }

  setTime(t: number): void {
    this.mat.uniforms.uTime!.value = t;
  }

  spawn(s: ParticleSpec): void {
    const i = this.head;
    this.head = (this.head + 1) % this.capacity;
    if (this.head === 0) this.wrapped = true;
    const A = this.attrs;
    writeVec(A.aPos!.array as Float32Array, i * 3, s.pos);
    writeVec(A.aVel!.array as Float32Array, i * 3, s.vel ?? ZERO);
    const c1 = s.c1 ?? s.c0;
    (A.aC0!.array as Float32Array).set([s.c0.r, s.c0.g, s.c0.b, s.alpha ?? 1], i * 4);
    (A.aC1!.array as Float32Array).set([c1.r, c1.g, c1.b], i * 3);
    (A.aP!.array as Float32Array).set([this.time + (s.delay ?? 0), Math.max(0.01, s.life), s.size0, s.size1 ?? s.size0], i * 4);
    (A.aQ!.array as Float32Array).set([s.shape, s.drag ?? 0, s.gravity ?? 0, s.rot ?? Math.random() * 6.283], i * 4);
    (A.aF!.array as Float32Array)[i] = s.floor ?? -1e5;
    this.dirtyMin = Math.min(this.dirtyMin, i);
    this.dirtyMax = Math.max(this.dirtyMax, i);
    this.used = Math.max(this.used, i + 1);
  }

  /** Upload this frame's spawns. */
  flush(): void {
    if (this.dirtyMax < 0) return;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.used;
    const full = this.wrapped;
    for (const a of Object.values(this.attrs)) {
      a.clearUpdateRanges();
      if (!full) a.addUpdateRange(this.dirtyMin * a.itemSize, (this.dirtyMax - this.dirtyMin + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    this.dirtyMin = Infinity;
    this.dirtyMax = -1;
    this.wrapped = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
