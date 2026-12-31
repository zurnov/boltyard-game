// Two more GPU ring-buffer layers used by Vfx:
//  StreakLayer — camera-facing ribbons between two points: tracers that fly from muzzle to
//                impact (BOLT), lingering beams that thin out (BEAM), and crackling energy
//                bolts (ZAP). Additive, written once per shot.
//  GroundLayer — flat quads lying on the ground: scorch marks (normal blend) or shockwave /
//                radar-ping / ripple / tar rings (additive).

import * as THREE from 'three';

export const BOLT = 0;
export const BEAM = 1;
export const ZAP = 2;
/** Lightning segment (Stage 7 Arc): constant width, hard flicker, no sideways crackle. */
export const FLICK = 3;

export const SCORCH = 0;
export const SHOCK = 1;
export const RIPPLE = 2;
export const PINGWAVE = 3;
export const SPLAT = 4;
/** Landing marker (Stage 7 Thumper): a thin ring with four ticks that closes in over its life. */
export const MARK = 5;

function quadGeo(): { index: THREE.BufferAttribute | null; pos: THREE.BufferAttribute } {
  const q = new THREE.PlaneGeometry(1, 1);
  return { index: q.index, pos: q.getAttribute('position') as THREE.BufferAttribute };
}

abstract class RingLayer {
  readonly mesh: THREE.Mesh;
  protected head = 0;
  /** Slots ever written: the draw covers only these (all once the ring has wrapped). */
  protected used = 0;
  protected dirtyMin = Infinity;
  protected dirtyMax = -1;
  protected readonly attrs: Record<string, THREE.InstancedBufferAttribute> = {};
  protected readonly mat: THREE.ShaderMaterial;

  constructor(
    readonly capacity: number,
    layout: Record<string, number>,
    vert: string,
    frag: string,
    blending: THREE.Blending,
    order: number,
  ) {
    const geo = new THREE.InstancedBufferGeometry();
    const q = quadGeo();
    geo.index = q.index;
    geo.setAttribute('position', q.pos);
    for (const [k, n] of Object.entries(layout)) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      this.attrs[k] = a;
      geo.setAttribute(k, a);
    }
    const p = this.attrs.aP!.array as Float32Array;
    for (let i = 0; i < capacity; i++) {
      p[i * 4] = -1e6;
      p[i * 4 + 1] = 1;
    }
    // no instances until the first write, then up to the high-water mark (flush); the mesh stays
    // visible so its shader still compiles on the first frame, not at the first shot
    geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending,
      toneMapped: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }

  get time(): number {
    return this.mat.uniforms.uTime!.value as number;
  }
  setTime(t: number): void {
    this.mat.uniforms.uTime!.value = t;
  }

  protected next(): number {
    const i = this.head;
    this.head = (this.head + 1) % this.capacity;
    this.dirtyMin = Math.min(this.dirtyMin, i);
    this.dirtyMax = Math.max(this.dirtyMax, i);
    this.used = Math.max(this.used, i + 1);
    return i;
  }

  protected set(name: string, i: number, ...v: number[]): void {
    const a = this.attrs[name]!;
    (a.array as Float32Array).set(v, i * a.itemSize);
  }

  flush(): void {
    if (this.dirtyMax < 0) return;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.used;
    for (const a of Object.values(this.attrs)) {
      a.clearUpdateRanges();
      a.addUpdateRange(this.dirtyMin * a.itemSize, (this.dirtyMax - this.dirtyMin + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    this.dirtyMin = Infinity;
    this.dirtyMax = -1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

// ------------------------------------------------------------------ streaks

const STREAK_VERT = /* glsl */ `
  attribute vec3 aA;
  attribute vec3 aB;
  attribute vec4 aC;   // rgb, seed
  attribute vec4 aP;   // birth, life, width, type
  attribute float aL;  // bolt length (m)
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vK;
  varying float vType;
  varying float vSeed;
  void main() {
    float t = uTime - aP.x;
    float k = t / aP.y;
    vK = k; vType = aP.w; vCol = aC.rgb; vSeed = aC.w;
    if (k < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 a = aA, b = aB;
    float len = length(b - a);
    vec3 dir = len > 1e-4 ? (b - a) / len : vec3(0.0, 0.0, 1.0);
    float w = aP.z;
    if (aP.w < 0.5) {
      // bolt: a segment of length aL flies from a to b over the life
      float head = min(len, k * (len + aL) * 1.0);
      float tail = max(0.0, head - aL);
      b = a + dir * head;
      a = a + dir * tail;
    } else if (aP.w < 2.5) {
      w *= (1.0 - k * 0.85);
    }
    float along = position.y + 0.5;      // 0..1
    vec3 p = mix(a, b, along);
    vec4 va = viewMatrix * vec4(a, 1.0);
    vec4 vb = viewMatrix * vec4(b, 1.0);
    vec4 vp = viewMatrix * vec4(p, 1.0);
    vec3 side = normalize(cross(vb.xyz - va.xyz, vp.xyz) + vec3(1e-5, 0.0, 0.0));
    float wob = 0.0;
    if (aP.w > 1.5 && aP.w < 2.5) {
      // zap: crackle sideways
      float n = sin(along * 37.0 + vSeed * 13.0 + floor(uTime * 30.0) * 3.1) * 0.6 + sin(along * 71.0 - vSeed * 7.0) * 0.4;
      wob = n * 0.18 * sin(along * 3.14159);
    }
    vp.xyz += side * (position.x * w + wob);
    vUv = vec2(position.x * 2.0, along);
    gl_Position = projectionMatrix * vp;
  }
`;

const STREAK_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vK;
  varying float vType;
  varying float vSeed;
  void main() {
    float across = abs(vUv.x);
    float core = 1.0 - smoothstep(0.0, 0.35, across);
    float glow = 1.0 - smoothstep(0.2, 1.0, across);
    float along = vUv.y;
    float fadeAlong = vType < 0.5 ? smoothstep(0.0, 0.7, along) : 1.0;
    float a = (glow * 0.7 + core) * fadeAlong;
    if (vType > 2.5) {
      // lightning: full strength, then hard on/off flicker as it dies
      float f = step(0.35, fract(sin(floor(vK * 9.0) * 12.9898 + vSeed * 78.233) * 43758.5453));
      a *= vK < 0.3 ? 1.0 : f * (1.0 - vK);
    } else if (vType > 0.5) a *= 1.0 - vK * vK;
    vec3 col = mix(vCol, vec3(1.0, 0.98, 0.92) * 1.4, core * (vType > 2.5 ? 0.4 : 0.75));
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }
`;

export class StreakLayer extends RingLayer {
  constructor(capacity: number) {
    super(capacity, { aA: 3, aB: 3, aC: 4, aP: 4, aL: 1 }, STREAK_VERT, STREAK_FRAG, THREE.AdditiveBlending, 13);
  }

  spawn(a: readonly number[] | THREE.Vector3, b: readonly number[] | THREE.Vector3, color: THREE.Color, width: number, life: number, type: number, boltLen = 3, delay = 0): void {
    const i = this.next();
    const A = a instanceof THREE.Vector3 ? [a.x, a.y, a.z] : a;
    const B = b instanceof THREE.Vector3 ? [b.x, b.y, b.z] : b;
    this.set('aA', i, A[0]!, A[1]!, A[2]!);
    this.set('aB', i, B[0]!, B[1]!, B[2]!);
    this.set('aC', i, color.r, color.g, color.b, Math.random() * 10);
    this.set('aP', i, this.time + delay, life, width, type);
    this.set('aL', i, boltLen);
  }
}

// ------------------------------------------------------------------ ground

const GROUND_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec4 aC;   // rgb, alpha
  attribute vec4 aP;   // birth, life, size0, size1
  attribute vec2 aT;   // type, seed
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vK;
  varying float vType;
  varying float vSeed;
  void main() {
    float t = uTime - aP.x;
    float k = t / aP.y;
    vK = k; vType = aT.x; vSeed = aT.y; vCol = aC;
    if (k < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float e = aT.x > 4.5 ? k : aT.x < 0.5 || aT.x > 3.5 ? min(1.0, k * 12.0) : 1.0 - pow(1.0 - k, 3.0);
    float size = mix(aP.z, aP.w, e);
    float c = cos(aT.y * 6.0), s = sin(aT.y * 6.0);
    if (aT.x > 4.5) { c = 1.0; s = 0.0; }
    vec2 q = mat2(c, s, -s, c) * position.xy * size;
    vUv = position.xy * 2.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(aPos + vec3(q.x, 0.0, q.y), 1.0);
  }
`;

const GROUND_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vK;
  varying float vType;
  varying float vSeed;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  void main() {
    float d = length(vUv);
    float a;
    vec3 col = vCol.rgb;
    if (vType > 4.5) {
      // landing marker: thin ring + four inward ticks, fades in, pulses faster near the end
      float ring = 1.0 - smoothstep(0.035, 0.08, abs(d - 0.9));
      vec2 ad = abs(vUv);
      float tick = (1.0 - smoothstep(0.04, 0.08, min(ad.x, ad.y))) * step(0.55, d) * step(d, 0.9);
      float fill = 0.16 * (1.0 - smoothstep(0.84, 0.9, d));
      float pulse = 0.75 + 0.25 * sin(vK * vK * 60.0);
      a = max(max(ring, tick * 0.9), fill) * pulse * smoothstep(0.0, 0.12, vK) * (1.0 - smoothstep(0.92, 1.0, vK));
    } else if (vType < 0.5 || vType > 3.5) {
      // scorch / splat: noisy blotch with radial streaks, fades at the end of life
      float ang = atan(vUv.y, vUv.x);
      float n = noise(vUv * 3.0 + vSeed * 9.0) * 0.22 + 0.12 * pow(abs(sin(ang * 5.0 + vSeed * 5.0)), 4.0);
      float edge = 0.66 + n;
      a = 1.0 - smoothstep(edge - 0.08, edge, d);
      a *= 0.8 + 0.2 * noise(vUv * 7.0 + vSeed);
      if (vType < 0.5) col *= 0.6 + 0.4 * smoothstep(0.0, 0.7, d);
      a *= 1.0 - smoothstep(0.75, 1.0, vK);
    } else {
      float w = vType > 2.5 ? 0.05 : 0.1 * (1.0 - vK) + 0.03;
      a = 1.0 - smoothstep(w * 0.3, w, abs(d - 0.92));
      if (vType > 2.5) a += 0.25 * (1.0 - smoothstep(0.0, 0.92, d)) * smoothstep(0.5, 0.92, d);
      a *= (1.0 - vK);

    }
    a *= vCol.a;
    if (a < 0.01 || d > 1.0) discard;
    gl_FragColor = vec4(col, a);
  }
`;

export class GroundLayer extends RingLayer {
  constructor(capacity: number, additive: boolean) {
    super(capacity, { aPos: 3, aC: 4, aP: 4, aT: 2 }, GROUND_VERT, GROUND_FRAG, additive ? THREE.AdditiveBlending : THREE.NormalBlending, additive ? 11 : 9);
  }

  spawn(pos: readonly number[], color: THREE.Color, alpha: number, life: number, size0: number, size1: number, type: number): void {
    const i = this.next();
    this.set('aPos', i, pos[0]!, pos[1]! + 0.04, pos[2]!);
    this.set('aC', i, color.r, color.g, color.b, alpha);
    this.set('aP', i, this.time, life, size0, size1);
    this.set('aT', i, type, Math.random());
  }
}
