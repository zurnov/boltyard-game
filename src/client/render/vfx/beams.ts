// Continuous beams (Stage 7 Sunbeam). Unlike the ring-buffer layers, a beam is live state:
// Vfx rewrites the whole (small) instance list every frame from the robots' weapon state
// (`beamOn` / `beamEnd`), so it follows the muzzle and the hit point exactly and switches
// off on the frame the beam stops (with a short fade-out instead of a pop).
// Look: a white-hot core inside a soft coloured glow, an energy ripple that runs from the
// lens to the target, and a slight heat wobble that grows towards the far end.

import * as THREE from 'three';

const VERT = /* glsl */ `
  attribute vec3 aA;
  attribute vec3 aB;
  attribute vec4 aC;   // rgb, intensity 0..1
  attribute vec2 aS;   // width, seed
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vLen;
  varying float vSeed;
  void main() {
    vCol = aC; vSeed = aS.y;
    if (aC.a <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float along = position.y + 0.5;           // 0 at the lens, 1 at the hit point
    vec3 p = mix(aA, aB, along);
    vLen = length(aB - aA);
    vec4 va = viewMatrix * vec4(aA, 1.0);
    vec4 vb = viewMatrix * vec4(aB, 1.0);
    vec4 vp = viewMatrix * vec4(p, 1.0);
    vec3 side = normalize(cross(vb.xyz - va.xyz, vp.xyz) + vec3(1e-5, 0.0, 0.0));
    // heat wobble: grows along the beam, never at the lens
    float wob = sin(along * vLen * 1.7 - uTime * 23.0 + aS.y * 7.0) * 0.035 * along;
    float w = aS.x * (0.8 + 0.2 * aC.a) * (1.0 + 0.25 * along);
    vp.xyz += side * (position.x * w + wob);
    vUv = vec2(position.x * 2.0, along);
    gl_Position = projectionMatrix * vp;
  }
`;

const FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vLen;
  varying float vSeed;
  void main() {
    float across = abs(vUv.x);
    float core = 1.0 - smoothstep(0.0, 0.18, across);
    float glow = pow(1.0 - smoothstep(0.0, 1.0, across), 2.0);
    // energy ripples travelling lens -> target (about 3 per metre, fast)
    float ph = vUv.y * vLen * 3.0 - uTime * 38.0 + vSeed;
    float ripple = 0.75 + 0.25 * sin(ph) * sin(ph * 0.37 + 1.3);
    float flick = 0.92 + 0.08 * sin(uTime * 71.0 + vSeed * 3.0);
    // soft ends so the ribbon does not show a hard cap
    float ends = smoothstep(0.0, 0.02, vUv.y) * (1.0 - smoothstep(0.985, 1.0, vUv.y));
    float a = (core * 1.0 + glow * 0.55 * ripple) * flick * ends * vCol.a;
    vec3 col = mix(vCol.rgb, vec3(1.0, 0.98, 0.9) * 1.5, core * 0.85);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }
`;

export class BeamPool {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly a: THREE.InstancedBufferAttribute;
  private readonly b: THREE.InstancedBufferAttribute;
  private readonly c: THREE.InstancedBufferAttribute;
  private readonly s: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(readonly capacity = 24) {
    const plane = new THREE.PlaneGeometry(1, 1, 1, 24);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = plane.index;
    geo.setAttribute('position', plane.getAttribute('position'));
    const mk = (k: number): THREE.InstancedBufferAttribute => {
      const at = new THREE.InstancedBufferAttribute(new Float32Array(capacity * k), k);
      at.setUsage(THREE.DynamicDrawUsage);
      return at;
    };
    this.a = mk(3);
    this.b = mk(3);
    this.c = mk(4);
    this.s = mk(2);
    geo.setAttribute('aA', this.a);
    geo.setAttribute('aB', this.b);
    geo.setAttribute('aC', this.c);
    geo.setAttribute('aS', this.s);
    geo.instanceCount = 0;
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
  }

  /** Start a frame's list. */
  begin(time: number): void {
    this.n = 0;
    this.mat.uniforms.uTime!.value = time;
  }

  push(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color, width: number, intensity: number, seed: number): void {
    if (this.n >= this.capacity) return;
    const i = this.n++;
    (this.a.array as Float32Array).set([from.x, from.y, from.z], i * 3);
    (this.b.array as Float32Array).set([to.x, to.y, to.z], i * 3);
    (this.c.array as Float32Array).set([color.r, color.g, color.b, intensity], i * 4);
    (this.s.array as Float32Array).set([width, seed], i * 2);
  }

  end(): void {
    this.geo.instanceCount = this.n;
    if (!this.n) return;
    for (const at of [this.a, this.b, this.c, this.s]) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.n * at.itemSize);
      at.needsUpdate = true;
    }
  }

  get count(): number {
    return this.n;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
