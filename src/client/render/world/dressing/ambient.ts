// Ambient particles for set dressing (not combat VFX): chimney smoke, steam vents,
// rising embers over molten metal, floating dust motes, snowfall. One Points draw call per
// system, updated on the CPU (a few hundred particles each), counts scaled by quality.

import * as THREE from 'three';
import { glowTexture, puffTexture } from '../textures';

export interface PuffEmitter {
  pos: THREE.Vector3;
  /** Initial velocity and random spread. */
  vel: THREE.Vector3;
  spread: number;
  rate: number;
  life: number;
  size: [number, number];
  /** Accumulated spawn credit. */
  acc?: number;
}

const vert = /* glsl */ `
  uniform float uPointScale;
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = aAlpha;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (900.0 / -mvPosition.z) * uPointScale;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const frag = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 color;
  varying float vAlpha;
  #include <fog_pars_fragment>
  void main() {
    vec4 t = texture2D(map, gl_PointCoord);
    gl_FragColor = vec4(color * t.rgb, t.a * vAlpha);
    #include <fog_fragment>
  }`;

/**
 * Point sizes are in pixels of the image being drawn: the 3D scene renders at its own pixel ratio
 * (renderer.getPixelRatio(): above the screen's when supersampled, below it under dynamic
 * resolution), so the scale is read from the renderer right before each draw.
 */
function pointsMaterial(opts: { color: string; additive?: boolean }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, color: { value: new THREE.Color(opts.color) }, uPointScale: { value: 1 } }]),
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: true,
  });
}

function sizedPoints(g: THREE.BufferGeometry, m: THREE.ShaderMaterial): THREE.Points {
  const p = new THREE.Points(g, m);
  p.onBeforeRender = (renderer) => {
    m.uniforms.uPointScale!.value = renderer.getPixelRatio();
  };
  return p;
}

/** A pool of billboard particles. */
export class ParticleSystem {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly size0: Float32Array;
  private readonly size1: Float32Array;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private next = 0;
  readonly emitters: PuffEmitter[] = [];

  constructor(
    readonly max: number,
    opts: { color: string; additive?: boolean; glow?: boolean; buoyancy?: number; drag?: number; fadeIn?: number },
  ) {
    this.pos = new Float32Array(max * 3).fill(-9999);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max).fill(1e9);
    this.life = new Float32Array(max).fill(1);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(max), 1);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(max), 1);
    g.setAttribute('aSize', this.sizeAttr);
    g.setAttribute('aAlpha', this.alphaAttr);
    const m = pointsMaterial(opts);
    m.uniforms.map!.value = opts.glow ? glowTexture() : puffTexture();
    this.points = sizedPoints(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.buoyancy = opts.buoyancy ?? 0;
    this.drag = opts.drag ?? 0.4;
    this.fadeIn = opts.fadeIn ?? 0.15;
  }

  private readonly buoyancy: number;
  private readonly drag: number;
  private readonly fadeIn: number;

  spawn(p: THREE.Vector3, v: THREE.Vector3, life: number, s0: number, s1: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x;
    this.vel[i * 3 + 1] = v.y;
    this.vel[i * 3 + 2] = v.z;
    this.age[i] = 0;
    this.life[i] = life;
    this.size0[i] = s0;
    this.size1[i] = s1;
  }

  private readonly tmpP = new THREE.Vector3();
  private readonly tmpV = new THREE.Vector3();

  update(dt: number): void {
    for (const e of this.emitters) {
      e.acc = (e.acc ?? Math.random()) + e.rate * dt;
      while (e.acc >= 1) {
        e.acc -= 1;
        this.tmpP.copy(e.pos);
        this.tmpV.set(e.vel.x + (Math.random() - 0.5) * e.spread, e.vel.y + (Math.random() - 0.5) * e.spread * 0.5, e.vel.z + (Math.random() - 0.5) * e.spread);
        this.spawn(this.tmpP, this.tmpV, e.life * (0.7 + Math.random() * 0.6), e.size[0], e.size[1]);
      }
    }
    const k = Math.exp(-this.drag * dt);
    const sz = this.sizeAttr.array as Float32Array;
    const al = this.alphaAttr.array as Float32Array;
    for (let i = 0; i < this.max; i++) {
      const a = (this.age[i] = this.age[i]! + dt);
      const t = a / this.life[i]!;
      if (t >= 1) {
        al[i] = 0;
        continue;
      }
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1]! + this.buoyancy * dt;
      this.vel[i * 3] = this.vel[i * 3]! * k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1]! * k;
      this.vel[i * 3 + 2] = this.vel[i * 3 + 2]! * k;
      this.pos[i * 3] = this.pos[i * 3]! + this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + this.vel[i * 3 + 2]! * dt;
      sz[i] = this.size0[i]! + (this.size1[i]! - this.size0[i]!) * Math.sqrt(t);
      al[i] = Math.min(1, t / this.fadeIn) * (1 - t) * (1 - t);
    }
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }
}

/** Particles that wrap inside a box around a centre (snow, dust motes). */
export class DriftField {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly seeds: Float32Array;

  constructor(
    readonly count: number,
    readonly box: { min: THREE.Vector3; max: THREE.Vector3 },
    readonly opts: { color: string; size: number; fall: number; sway: number; additive?: boolean; opacity?: number; hole?: { x: number; z: number; r: number } },
  ) {
    this.pos = new Float32Array(count * 3);
    this.seeds = new Float32Array(count);
    const hole = opts.hole;
    for (let i = 0; i < count; i++) {
      // `hole`: a vertical cylinder kept clear (the garage robot); specks sway only a few cm
      for (let tries = 0; tries < 20; tries++) {
        this.pos[i * 3] = box.min.x + Math.random() * (box.max.x - box.min.x);
        this.pos[i * 3 + 2] = box.min.z + Math.random() * (box.max.z - box.min.z);
        if (!hole || Math.hypot(this.pos[i * 3]! - hole.x, this.pos[i * 3 + 2]! - hole.z) > hole.r) break;
      }
      this.pos[i * 3 + 1] = box.min.y + Math.random() * (box.max.y - box.min.y);
      this.seeds[i] = Math.random() * 100;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const sizes = new Float32Array(count).map(() => opts.size * (0.6 + Math.random() * 0.8));
    g.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(count).fill(opts.opacity ?? 0.9), 1));
    const m = pointsMaterial(opts);
    m.uniforms.map!.value = glowTexture();
    this.points = sizedPoints(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  update(time: number, dt: number): void {
    const b = this.box;
    const h = b.max.y - b.min.y;
    for (let i = 0; i < this.count; i++) {
      const s = this.seeds[i]!;
      let y = this.pos[i * 3 + 1]! - this.opts.fall * dt * (0.7 + (s % 1) * 0.6);
      if (y < b.min.y) y += h;
      if (y > b.max.y) y -= h;
      this.pos[i * 3 + 1] = y;
      this.pos[i * 3] = this.pos[i * 3]! + Math.sin(time * 0.7 + s) * this.opts.sway * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + Math.cos(time * 0.5 + s * 1.3) * this.opts.sway * dt;
    }
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
