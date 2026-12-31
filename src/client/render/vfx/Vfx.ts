// Battle effects (§2.12 "Effects"): stylised, chunky, pooled. Four GPU ring-buffer layers
// (normal + additive billboard particles, tracer ribbons, ground decals/rings) plus a small
// CPU pool of tumbling debris chunks. Everything is driven by SimEvents (handleEvents) and
// by per-frame state (update: projectile trails, cone flames, damaged-module smoke, wreck
// smoke, speed streaks, water wakes, veil shimmer, bulkhead shimmer).
//
// Public API kept from Stage 2: root, shake, tracer(), beam(), explosion(), burst(), update(dt).
// New: handleEvents(events, ctx), setContext(ctx), setQuality(q), hitStop, dispose().

import * as THREE from 'three';
import type { ModuleSlot, RobotId, Vec3 } from '../../../shared/types';
import type { SimEvent } from '../../../sim/events';
import type { Robot } from '../../../sim/Robot';
import { muzzlePos } from '../../../sim/weapons/common';
import type { World } from '../../../sim/World';
import { MASK_MAP_ONLY } from '../../../sim/physics';
import { BeamPool } from './beams';
import { BEAM, BOLT, FLICK, GroundLayer, MARK, PINGWAVE, RIPPLE, SCORCH, SHOCK, SPLAT, StreakLayer, ZAP } from './layers';
import { turretMuzzleAlong } from '../world/devices/turretAim';
import { boomLook, DEVICE_FX, PICKUP_FX, projectileLook, shotLook } from './looks';
import { FLAKE, GLOW, ParticleLayer, PUFF, RING, SPARK, STAR, type ParticleSpec } from './particles';

export type FxQuality = 'low' | 'medium' | 'high';

/** What Vfx may read from a robot view (all optional; see A1's RobotView). */
export interface FxRobotView {
  root?: THREE.Object3D;
  model?: { modules: Partial<Record<ModuleSlot, THREE.Object3D | null>> };
  damageEmitters?(): { slot: string; kind: 'smoke' | 'spark' | 'fire'; obj: THREE.Object3D; intensity: number }[];
  /** `j` = barrel of a Twin (0 = robot's left). */
  muzzleWorld?(i: number, out?: THREE.Vector3, j?: number): THREE.Vector3;
  muzzleCount?(i: number): number;
}

/** Stage 7 frame motion anchors (render/parts/pack1Frames.ts): userData.fx + intensity 0..1. */
type MotionAnchorView = { model?: { motionAnchors?(): THREE.Object3D[] } };

interface BeamFx {
  from: THREE.Vector3;
  to: THREE.Vector3;
  level: number;
  on: boolean;
  seed: number;
  lastScorch: THREE.Vector3;
  ground: number;
  groundAt: number;
}

export interface FxContext {
  world: World;
  localId: RobotId;
  camera?: THREE.Camera;
  views?: { get(id: RobotId): FxRobotView | undefined };
  quality?: FxQuality;
}

const col = (hex: string, mult = 1): THREE.Color => new THREE.Color(hex).multiplyScalar(mult);
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
const v3 = (p: Vec3 | THREE.Vector3): THREE.Vector3 => (p instanceof THREE.Vector3 ? p.clone() : V(p[0], p[1], p[2]));
function randDir(out = V()): THREE.Vector3 {
  const u = Math.random() * 2 - 1;
  const t = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}
/** Random unit vector within `spread` radians of `dir`. */
function coneDir(dir: THREE.Vector3, spread: number, out = V()): THREE.Vector3 {
  randDir(out).multiplyScalar(Math.tan(spread) * Math.random());
  return out.add(dir).normalize();
}

/** Launch speed for a particle with exponential `drag` to travel `reach` m over `life` s. */
function launch(reach: number, drag: number, life: number): number {
  return (reach * drag) / (1 - Math.exp(-drag * life));
}

const SMOKE_DARK = col('#3a3532');
const SMOKE_GREY = col('#7a726a');
const SMOKE_LIGHT = col('#d9d2c6');
const DUST = col('#b8a58a');
const BRASS = col('#d9a441');
const SUN_CORE = col('#ffb35a', 1.8);
const SUN_GLOW = col('#ff8a2a', 1.2);

interface Chunk {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  size: number;
  color: THREE.Color;
  life: number;
  max: number;
  ground: number;
  smoke: boolean;
  bounced: number;
}

interface Follow {
  robotId: RobotId;
  until: number;
  kind: 'jump' | 'speed';
}

const QUALITY_MULT: Record<FxQuality, number> = { low: 0.45, medium: 0.75, high: 1 };
const MAX_CHUNKS = 220;

export class Vfx {
  readonly root = new THREE.Group();
  /** Camera shake amount 0..1, decays each frame. Read by the camera, which applies the shake setting (issue #61: ThirdPersonCamera.shakeScale). */
  shake = 0;
  /** Seconds of remaining hit-stop (effects freeze briefly on big nearby hits). */
  hitStop = 0;
  /** Issue #61: hit-stop slows the effects only while this is on (off when camera shake is at 0 %). */
  allowHitStop = true;
  private normal = new ParticleLayer(5000, false);
  private add = new ParticleLayer(4500, true);
  private streaks = new StreakLayer(1100);
  private beamPool = new BeamPool(24);
  private beamFx = new Map<number, BeamFx>();
  /** Scatterpack bomblet projectile ids (no muzzle flash / sound; small blasts). */
  private bomblets = new Set<number>();
  /** clusterSplit positions in the batch being handled (the shell's own explosion becomes the split pop). */
  private splitsNow: THREE.Vector3[] = [];
  private scorch = new GroundLayer(120, false);
  private rings = new GroundLayer(120, true);
  private chunkMesh: THREE.InstancedMesh;
  private chunks: Chunk[] = [];
  private time = 0;
  private q = 1;
  private ctx: FxContext | null = null;
  private acc = new Map<string, number>();
  /**
   * Cone weapons (flame / spray) drawn as a steady jet: a cone tick fires only every 1 / rate
   * s, and a robot's `firing` flag is up for that one tick, so each tick (event or flag) keeps
   * the jet burning until `until`, aimed at `end` (the cone's range or the wall it meets).
   */
  private cones = new Map<string, { until: number; end: Vec3 }>();
  private projLast = new Map<number, THREE.Vector3>();
  private follows: Follow[] = [];
  private mineDust: { pos: THREE.Vector3; until: number; color: THREE.Color }[] = [];
  private wrecks = new Map<RobotId, number>();
  private waterZones: { cx: number; cz: number; hx: number; hz: number; c: number; s: number; y: number; kind: string }[] | null = null;
  private tmp = V();
  private tmp2 = V();
  private m4 = new THREE.Matrix4();
  private qt = new THREE.Quaternion();

  constructor() {
    const g = new THREE.DodecahedronGeometry(0.5, 0);
    g.scale(1, 0.6, 0.8);
    this.chunkMesh = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_CHUNKS);
    this.chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chunkMesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.chunkMesh.count = 0;
    this.chunkMesh.frustumCulled = false;
    this.chunkMesh.castShadow = false;
    this.root.add(this.scorch.mesh, this.rings.mesh, this.normal.mesh, this.add.mesh, this.streaks.mesh, this.beamPool.mesh, this.chunkMesh);
  }

  setQuality(q: FxQuality): void {
    this.q = QUALITY_MULT[q] ?? 1;
  }

  setContext(ctx: FxContext): void {
    if (this.ctx?.world !== ctx.world) {
      this.waterZones = null;
      this.wrecks.clear();
      this.projLast.clear();
      this.beamFx.clear();
      this.bomblets.clear();
    }
    this.ctx = ctx;
    if (ctx.quality) this.setQuality(ctx.quality);
  }

  /** Count scaled by quality (at least `min`). */
  private n(count: number, min = 1): number {
    const v = count * this.q;
    const i = Math.floor(v) + (Math.random() < v - Math.floor(v) ? 1 : 0);
    return Math.max(min, i);
  }

  /** Floor applied to puffs spawned while set (soft fade near the ground). */
  private floorY = -1e5;
  private paused = false;

  /** Freeze effect time (single-player pause). */
  setPaused(on: boolean): void {
    this.paused = on;
  }

  private P(s: ParticleSpec, additive = false): void {
    if (s.floor === undefined && this.floorY > -1e4) s.floor = this.floorY;
    (additive ? this.add : this.normal).spawn(s);
  }

  private camDist(p: THREE.Vector3 | Vec3): number {
    const cam = this.ctx?.camera;
    if (!cam) return 20;
    const e = cam.matrixWorld.elements;
    const x = p instanceof THREE.Vector3 ? p.x : p[0];
    const y = p instanceof THREE.Vector3 ? p.y : p[1];
    const z = p instanceof THREE.Vector3 ? p.z : p[2];
    return Math.hypot(x - e[12]!, y - e[13]!, z - e[14]!);
  }

  private addShake(amount: number, at?: THREE.Vector3 | Vec3, radius = 30): void {
    const k = at ? Math.max(0, 1 - this.camDist(at) / radius) : 1;
    this.shake = Math.min(1, this.shake + amount * k);
  }

  private groundBelow(p: THREE.Vector3): number {
    const w = this.ctx?.world;
    if (!w) return p.y - 1;
    try {
      const hit = w.physics.raycast([p.x, p.y + 0.5, p.z], [0, -1, 0], 30, MASK_MAP_ONLY);
      return hit ? hit.point[1] : p.y - 1;
    } catch {
      return p.y - 1;
    }
  }

  // ------------------------------------------------------------------ building blocks

  muzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3, size: number, color: string, smoke = 0.3): void {
    const c = col(color, 2.2);
    this.P({ pos, c0: c, c1: col(color, 1.2), life: 0.06, size0: size * 1.3, size1: size * 1.9, shape: STAR }, true);
    this.P({ pos: this.tmp.copy(dir).multiplyScalar(size * 0.6).add(pos).clone(), c0: col(color, 1.6), life: 0.05, size0: size * 0.9, size1: size * 1.2, shape: STAR }, true);
    this.P({ pos, c0: col(color, 1.2), life: 0.12, size0: size * 2.2, size1: size * 2.8, shape: GLOW, alpha: 0.6 }, true);
    for (let i = 0, n = this.n(smoke * 3); i < n; i++) {
      const d = coneDir(dir, 0.6).multiplyScalar(rnd(1, 3));
      d.y += 0.6;
      this.P({ pos, vel: d, c0: SMOKE_LIGHT, c1: SMOKE_GREY, alpha: 0.55, life: rnd(0.4, 0.8), size0: size * 0.5, size1: size * 1.6, shape: PUFF, drag: 3, gravity: -1 });
    }
  }

  sparks(pos: THREE.Vector3, n: number, speed: number, color: string, dir?: THREE.Vector3, spread = 1.2, size = 0.07): void {
    const c = col(color, 2);
    for (let i = 0, k = this.n(n); i < k; i++) {
      const d = dir ? coneDir(dir, spread) : randDir();
      d.multiplyScalar(speed * rnd(0.4, 1.1));
      this.P({ pos, vel: d, c0: c, c1: col(color, 0.6), life: rnd(0.2, 0.45), size0: size, size1: size * 0.6, shape: SPARK, drag: 2.5, gravity: 14 }, true);
    }
  }

  puffs(pos: THREE.Vector3, n: number, c0: THREE.Color, c1: THREE.Color, size: number, spread: number, rise = 1.2, life = 1.2, alpha = 0.9): void {
    for (let i = 0, k = this.n(n); i < k; i++) {
      const d = randDir().multiplyScalar(spread * rnd(0.3, 1));
      d.y = Math.abs(d.y) * 0.6 + rise * rnd(0.5, 1);
      this.P({ pos: this.tmp.copy(randDir()).multiplyScalar(size * 0.3).add(pos).clone(), vel: d, c0, c1, alpha, life: life * rnd(0.7, 1.3), size0: size * rnd(0.5, 0.8), size1: size * rnd(1.3, 1.9), shape: PUFF, drag: 2.2, gravity: -0.6 });
    }
  }

  ring(pos: THREE.Vector3, size: number, color: string, life = 0.3): void {
    this.P({ pos, c0: col(color, 1.6), life, size0: size * 0.3, size1: size, shape: RING }, true);
  }

  hitSparks(pos: THREE.Vector3, amount: number, dir?: THREE.Vector3): void {
    const s = Math.min(1.6, 0.6 + amount / 30);
    this.P({ pos, c0: col('#fff2c0', 2), life: 0.07, size0: 0.5 * s, size1: 0.9 * s, shape: STAR }, true);
    this.sparks(pos, 5 + amount / 4, 9, '#ffc45a', dir, 1.1, 0.07);
    for (let i = 0, k = this.n(2 + amount / 12); i < k; i++) {
      this.P({ pos, vel: randDir().multiplyScalar(rnd(2, 5)).add(V(0, 3, 0)), c0: col('#55504a'), life: rnd(0.4, 0.8), size0: 0.08, size1: 0.06, shape: FLAKE, gravity: 16, drag: 0.6 });
    }
  }

  fireball(pos: THREE.Vector3, radius: number, look = boomLook('volley')): void {
    const r = Math.min(2.6, radius * look.scale);
    const fire = col(look.fire, 1.8);
    const core = col(look.core, 2.4);
    const smoke = col(look.smoke);
    // flash (lifted so the big billboards do not slice into the floor)
    const up = pos.clone().add(V(0, r * 0.7, 0));
    this.P({ pos: up, c0: col(look.core, 1.6), life: 0.08, size0: r * 1.1, size1: r * 1.8, shape: STAR }, true);
    this.P({ pos: up, c0: col(look.fire, 1), life: 0.3, size0: r * 1.6, size1: r * 2.6, shape: GLOW, alpha: 0.4 }, true);
    this.P({ pos: up, c0: col(look.core, 1.3), life: 0.25, size0: r * 0.5, size1: r * 3, shape: RING }, true);
    // fire core puffs (bright, normal blend so they occlude)
    for (let i = 0, k = this.n(8 * Math.min(2, r), 4); i < k; i++) {
      const d = randDir().multiplyScalar(r * rnd(1.5, 3.5));
      d.y = Math.abs(d.y) + r * 0.8;
      this.P({ pos, vel: d, c0: core, c1: fire, life: rnd(0.25, 0.45), size0: r * rnd(0.5, 0.8), size1: r * rnd(0.9, 1.3), shape: PUFF, drag: 5 });
    }
    // smoke that rises after the fire
    for (let i = 0, k = this.n(6 * Math.min(1.6, r), 3); i < k; i++) {
      const d = randDir().multiplyScalar(r * rnd(0.8, 2));
      d.y = Math.abs(d.y) * 0.5 + rnd(1, 2.5);
      this.P({ pos: this.tmp.copy(randDir()).multiplyScalar(r * 0.5).add(pos).clone(), vel: d, c0: smoke.clone().lerp(fire, 0.12), c1: smoke, alpha: 0.7, life: rnd(1.1, 1.9), size0: r * 0.45, size1: r * rnd(0.9, 1.3), shape: PUFF, drag: 1.6, gravity: -0.9, delay: rnd(0.04, 0.15) });
    }
    this.sparks(pos, 18 * Math.min(2, r), 16 * Math.min(1.6, r), look.sparks, undefined, 1, 0.1);
  }

  explosionAt(pos: THREE.Vector3, radius: number, weaponId: string): void {
    const look = boomLook(weaponId);
    const ground = this.groundBelow(pos);
    this.floorY = ground;
    this.fireball(pos, radius, look);
    if (pos.y - ground < radius * 1.2) {
      const gp = [pos.x, ground, pos.z];
      this.rings.spawn(gp, col(look.core, 1.2), 1, 0.45, radius * 0.4, radius * 2.6, SHOCK);
      const snow = /frost|ice|snow/i.test(this.ctx?.world.map.theme ?? '') || /frost/i.test(this.ctx?.world.map.id ?? '');
      this.scorch.spawn(gp, col(snow ? '#5a6470' : '#2a2018'), snow ? 0.45 : 0.6, 9, radius * 0.75, radius * 0.8, SCORCH);
      // dust skirt
      for (let i = 0, k = this.n(8); i < k; i++) {
        const a = (i / 8) * Math.PI * 2;
        this.P({ pos: V(pos.x, ground + 0.2, pos.z), vel: V(Math.cos(a) * radius * 3, 0.6, Math.sin(a) * radius * 3), c0: DUST, c1: col('#8a7c6a'), alpha: 0.45, life: rnd(0.5, 0.8), size0: radius * 0.18, size1: radius * 0.5, shape: PUFF, drag: 4 });
      }
    }
    this.debris(pos, look.debris, ground, '#4a4440', radius);
    if (look.dust && pos.y - ground < radius) {
      // lob shells dig in: a dust column, a low rolling dust ring and thrown clods of dirt
      const snow = /frost|ice|snow/i.test(this.ctx?.world.map.theme ?? '');
      const dc = snow ? col('#e8eef4') : DUST;
      const dc1 = snow ? col('#b8c2cc') : col('#8a7c6a');
      for (let i = 0, k = this.n(10 * look.dust, 4); i < k; i++) {
        this.P({ pos: V(pos.x + rnd(-0.6, 0.6), ground + 0.3, pos.z + rnd(-0.6, 0.6)), vel: V(rnd(-1, 1), rnd(4, 8), rnd(-1, 1)), c0: dc, c1: dc1, alpha: 0.55, life: rnd(1, 1.6), size0: 0.5, size1: rnd(1.2, 1.8), shape: PUFF, drag: 2.4, gravity: 1.5, delay: rnd(0, 0.08) });
      }
      for (let i = 0, k = this.n(12 * look.dust, 6); i < k; i++) {
        const a = (i / 12) * Math.PI * 2 + rnd(-0.2, 0.2);
        this.P({ pos: V(pos.x, ground + 0.25, pos.z), vel: V(Math.cos(a) * rnd(5, 8), rnd(0.4, 1), Math.sin(a) * rnd(5, 8)), c0: dc, c1: dc1, alpha: 0.45, life: rnd(0.9, 1.3), size0: 0.35, size1: 1.2, shape: PUFF, drag: 3.2, floor: ground });
      }
      this.debris(pos, 8 * look.dust, ground, snow ? '#9aa4ae' : '#6a5038', radius * 0.8);
    }
    this.floorY = -1e5;
    this.addShake(0.25 + radius * 0.12, pos, 35);
    if (this.camDist(pos) < 14 && radius >= 2.5) this.hitStop = Math.max(this.hitStop, 0.05);
  }

  debris(pos: THREE.Vector3, n: number, ground: number, color: string, power = 2, smoke = false): void {
    for (let i = 0, k = this.n(n, 0); i < k; i++) {
      if (this.chunks.length >= MAX_CHUNKS) this.chunks.shift();
      const vel = randDir().multiplyScalar(rnd(3, 6) * Math.min(2.2, 0.6 + power * 0.3));
      vel.y = Math.abs(vel.y) * 1.2 + rnd(3, 7);
      const c = new THREE.Color(color).offsetHSL(0, 0, rnd(-0.08, 0.08));
      this.chunks.push({
        pos: pos.clone().add(randDir().multiplyScalar(0.3)),
        vel,
        rot: new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6)),
        spin: randDir().multiplyScalar(rnd(4, 12)),
        size: rnd(0.12, 0.32) * Math.min(1.8, 0.7 + power * 0.2),
        color: c,
        life: rnd(2.5, 4),
        max: 4,
        ground,
        smoke: smoke && Math.random() < 0.5,
        bounced: 0,
      });
    }
  }

  // ------------------------------------------------------------------ legacy API

  tracer(from: Vec3, to: Vec3, color: THREE.ColorRepresentation, width = 0.06, life = 0.08): void {
    this.streaks.spawn(from, to, new THREE.Color(color).multiplyScalar(1.6), width, life, life > 0.15 ? BEAM : BOLT, 3);
  }

  /** A one-frame beam (legacy cone visual). Emits flame-like puffs instead of a box. */
  beam(from: THREE.Vector3 | Vec3, to: Vec3, color: THREE.ColorRepresentation, width: number): void {
    if (Math.random() > 0.35 * this.q) return;
    const a = v3(from);
    const d = V(to[0] - a.x, to[1] - a.y, to[2] - a.z);
    const len = d.length();
    d.normalize();
    const c = new THREE.Color(color);
    this.P({ pos: a, vel: d.multiplyScalar(len * 1.6), c0: c.clone().multiplyScalar(2), c1: SMOKE_GREY, alpha: 0.85, life: 0.5, size0: width * 0.3, size1: width * 1.6, shape: PUFF, drag: 2.2, gravity: -2 });
  }

  explosion(pos: Vec3, radius: number, color: THREE.ColorRepresentation = 0xffa040): void {
    void color;
    this.explosionAt(v3(pos), radius, 'volley');
  }

  burst(pos: Vec3 | THREE.Vector3, radius: number, color: THREE.ColorRepresentation, life: number): void {
    const p = v3(pos);
    const c = new THREE.Color(color).multiplyScalar(1.8);
    this.P({ pos: p, c0: c, life: Math.max(0.06, life), size0: radius * 0.6, size1: radius * 1.6, shape: GLOW }, true);
    if (radius > 0.6) this.P({ pos: p, c0: c, life: Math.max(0.1, life * 1.4), size0: radius * 0.4, size1: radius * 2, shape: RING }, true);
  }

  // ------------------------------------------------------------------ events

  handleEvents(events: SimEvent[], ctx: FxContext): void {
    this.setContext(ctx);
    const world = ctx.world;
    // Stage 7: a cluster shell's split is reported after its bomblets' spawns and its own
    // explosion in the same tick, so look ahead once per batch.
    this.splitsNow.length = 0;
    for (const e of events) {
      if (e.type !== 'clusterSplit') continue;
      for (const id of e.bomblets) this.bomblets.add(id);
      this.splitsNow.push(v3(e.pos));
    }
    for (const e of events) {
      try {
        this.onEvent(e, world);
      } catch (err) {
        // Never let a malformed or new event break the frame.
        if (import.meta.env?.DEV) console.debug('[vfx] event skipped', e.type, err);
      }
    }
  }

  private onEvent(e: SimEvent, world: World): void {
    const localId = this.ctx?.localId ?? -1;
    switch (e.type) {
      case 'shot': {
        const L = shotLook(e.weaponId);
        // a turret's round leaves its drawn muzzle (on the sim's shot line, ahead of the fire point)
        const tm = e.weapon === null ? turretMuzzleAlong(e.weaponId, e.from, e.to) : null;
        const from = tm ? v3(tm) : this.modelMuzzle(e.robotId, e.weapon, e.from);
        const to = v3(e.to);
        const dir = to.clone().sub(from).normalize();
        this.muzzleFlash(from, dir, L.flash, L.flashColor, L.smoke);
        if (e.weaponId === 'churn' || e.weaponId === 'stitch') this.casing(from, dir, e.weaponId === 'churn' ? 1 : 0.7);
        const c = col(L.color, 1.7);
        if (L.tracer === 'beam') {
          this.streaks.spawn(from, to, c, L.width, L.life, BEAM);
          this.streaks.spawn(from, to, col(L.color, 0.9), L.width * 2.6, L.life * 0.5, BEAM);
          if (e.weaponId === 'longshot') {
            // lingering smoke line along the sniper path
            const len = from.distanceTo(to);
            for (let s = 1; s < len; s += 2.2 / this.q) {
              const p = from.clone().addScaledVector(dir, s);
              this.P({ pos: p, vel: randDir().multiplyScalar(0.25), c0: SMOKE_LIGHT, c1: SMOKE_GREY, alpha: 0.35, life: rnd(0.8, 1.3), size0: 0.15, size1: 0.5, shape: PUFF, drag: 1, gravity: -0.3 });
            }
          }
        } else if (L.tracer === 'jag') {
          this.lightning(from, to, L.color, L.width, L.life, true);
        } else if (L.tracer === 'zap') {
          this.streaks.spawn(from, to, c, L.width, L.life, ZAP);
          this.streaks.spawn(from, to, col(L.color, 0.8), L.width * 0.6, L.life * 0.7, ZAP);
        } else if (L.tracer === 'bolt') {
          const len = from.distanceTo(to);
          this.streaks.spawn(from, to, c, L.width, Math.max(0.06, L.life * Math.min(2, len / 25)), BOLT, L.boltLen);
        }
        this.impact(to, dir, L.impact, L.impactSize, e.hit, L.color);
        if (e.robotId === localId) this.addShake(L.shake);
        break;
      }
      case 'coneShot': {
        // the jet itself; the puffs where it lands come with the damage events
        if (e.weapon !== null) {
          const r = world.getRobot(e.robotId);
          if (r) this.holdCone(r, e.weapon, e.to);
        } else {
          // a Torch turret tick (5 a second): one puff of flame from the nozzle to the cone's end
          const from = v3(turretMuzzleAlong(e.weaponId, e.from, e.to) ?? e.from);
          const dir = v3(e.to).sub(from);
          const len = Math.max(1, dir.length());
          dir.normalize();
          for (let k = Math.round(10 * this.q); k > 0; k--) {
            const life = rnd(0.4, 0.55);
            this.P({ pos: from, vel: coneDir(dir, 0.25).multiplyScalar(launch(len * rnd(0.7, 1), 2.4, life)), c0: col('#fff0a0', 2.4), c1: col('#ff4a12', 1.4), alpha: 0.9, life, size0: 0.2, size1: rnd(1.1, 1.7), shape: PUFF, drag: 2.4, gravity: -3, delay: rnd(0, 0.18) });
          }
        }
        break;
      }
      case 'projectileSpawned': {
        if (this.isBomblet(e.projectileId, world)) break;
        const L = projectileLook(e.weaponId);
        const r = world.getRobot(e.robotId);
        // a Lob turret's rocket starts inside its pod: the flash goes at the tube mouth, along the launch
        const pr = e.weaponId === 'lob' ? world.projectiles.find((x) => x.id === e.projectileId) : undefined;
        const tm = pr ? turretMuzzleAlong(e.weaponId, e.pos, [e.pos[0] + pr.vel[0], e.pos[1] + pr.vel[1], e.pos[2] + pr.vel[2]]) : null;
        const p = tm ? v3(tm) : this.modelMuzzle(e.robotId, null, e.pos);
        const dir = tm && pr ? V(pr.vel[0], pr.vel[1], pr.vel[2]).normalize() : r ? V(Math.sin(r.upperYaw), 0, Math.cos(r.upperYaw)) : V(0, 0, 1);
        if (e.weaponId === 'slugger') {
          // one heavy report: big flash, a short blast cone and a smoke ring
          this.muzzleFlash(p, dir, 0.8, '#ffd890', 1.2);
          this.sparks(p, 8, 14, '#ffd27a', dir, 0.35, 0.06);
          this.P({ pos: p.clone().addScaledVector(dir, 0.3), c0: col('#ffe2a0', 1), life: 0.18, size0: 0.2, size1: 1, shape: RING, alpha: 0.35 }, true);
          if (e.robotId === localId) this.addShake(0.2);
          break;
        }
        if (e.weaponId === 'thumper') {
          // mortar thump: flash plus a fat smoke puff pushed up out of the tube
          this.muzzleFlash(p, dir, 0.8, '#ffb24a', 0.4);
          for (let i = 0, k = this.n(6, 3); i < k; i++) {
            this.P({ pos: p, vel: coneDir(V(dir.x * 0.5, 1, dir.z * 0.5).normalize(), 0.5).multiplyScalar(rnd(1.5, 4)), c0: SMOKE_LIGHT, c1: SMOKE_GREY, alpha: 0.6, life: rnd(0.8, 1.3), size0: 0.3, size1: rnd(0.9, 1.3), shape: PUFF, drag: 2.5, gravity: -0.6 });
          }
          if (e.robotId === localId) this.addShake(0.14);
          break;
        }
        this.muzzleFlash(p, dir, L.head * 1.4, L.color, 0.8);
        if (e.robotId === localId) this.addShake(0.05 + L.head * 0.08);
        break;
      }
      case 'projectileExpired': {
        const L = projectileLook(e.weaponId);
        const p = v3(e.pos);
        this.puffs(p, 4, col(L.smoke), SMOKE_GREY, 0.5, 1, 0.5, 0.8, 0.7);
        this.sparks(p, 5, 4, L.color);
        this.projLast.delete(e.projectileId);
        break;
      }
      case 'explosion': {
        const p = v3(e.pos);
        if (e.weaponId === 'scatterpack' && this.splitsNow.some((q) => q.distanceToSquared(p) < 1)) break; // the split pop shows it
        const look = boomLook(e.weaponId);
        if (look.kind === 'punch') this.punch(p, look, e.weaponId === 'slugger' ? 1 : 0.6);
        else if (e.weaponId === 'scatterpack') this.bombletBlast(p);
        else this.explosionAt(p, Math.max(0.8, e.radius), e.weaponId);
        break;
      }
      // ---------------------------------------------------------- Stage 7 (content pack 1)
      case 'beamStart': {
        const from = this.modelMuzzle(e.robotId, e.weapon, e.from);
        this.P({ pos: from, c0: col('#fff0c0', 2.2), life: 0.09, size0: 0.4, size1: 1.1, shape: STAR }, true);
        this.P({ pos: from, c0: SUN_GLOW, life: 0.25, size0: 0.2, size1: 1.4, shape: RING, alpha: 0.7 }, true);
        if (e.robotId === localId) this.addShake(0.05);
        break;
      }
      case 'beamStop': {
        const b = this.beamFx.get(e.robotId * 8 + e.weapon);
        if (b) {
          // lens cools: a curl of smoke, a few dying embers at the last hit point
          this.puffs(b.from, 2, SMOKE_LIGHT, SMOKE_GREY, 0.25, 0.4, 0.8, 0.9, 0.45);
          this.sparks(b.to, 4, 3, '#ffb35a', V(0, 1, 0), 1.2, 0.05);
        }
        break;
      }
      case 'chainJump': {
        const a = v3(e.from);
        const b = v3(e.to);
        this.lightning(a, b, '#7cccff', 0.055, 0.16, false, 0.03);
        for (const q of [a, b]) {
          this.P({ pos: q, c0: col('#d8f6ff', 2), life: 0.1, size0: 0.35, size1: 0.8, shape: STAR }, true);
          this.sparks(q, 7, 6, '#9fe0ff', undefined, 1, 0.05);
        }
        this.P({ pos: b, c0: col('#6ac8ff', 1.2), life: 0.3, size0: 0.4, size1: 1.4, shape: GLOW, alpha: 0.5 }, true);
        break;
      }
      case 'ricochet': {
        const p = v3(e.pos);
        const n = V(e.normal[0], e.normal[1], e.normal[2]);
        this.P({ pos: p, c0: col('#fff2c8', 2.2), life: 0.07, size0: 0.35, size1: 0.7, shape: STAR }, true);
        this.P({ pos: p, c0: col('#ffc27a', 1.5), life: 0.2, size0: 0.15, size1: 0.9, shape: RING, alpha: 0.8 }, true);
        this.sparks(p, 10, 9, '#ffcf7a', n, 0.9, 0.06);
        this.puffs(p, 2, DUST, col('#8a7c6a'), 0.3, 0.6, 0.4, 0.6, 0.55);
        break;
      }
      case 'lobLaunch':
        this.landingMarker(e.from, e.vel, e.gravity, e.robotId, e.weaponId);
        break;
      case 'clusterSplit': {
        const p = v3(e.pos);
        this.P({ pos: p, c0: col('#fff4c0', 2.4), life: 0.09, size0: 0.8, size1: 1.6, shape: STAR }, true);
        this.P({ pos: p, c0: col('#ffb05a', 1.4), life: 0.28, size0: 0.4, size1: 2.6, shape: RING }, true);
        this.P({ pos: p, c0: col('#ff9a3a', 1), life: 0.25, size0: 1.2, size1: 2, shape: GLOW, alpha: 0.45 }, true);
        this.puffs(p, 5, SMOKE_GREY, SMOKE_DARK, 0.7, 1.4, 1, 1.3, 0.7);
        this.sparks(p, 14, 10, '#ffd27a', V(0, 1, 0), 1.1, 0.08);
        this.addShake(0.12, p, 25);
        break;
      }
      case 'damage': {
        if (e.splash || e.weaponId === 'sunbeam') break; // the beam draws its own impact
        const p = v3(e.pos);
        if (e.weaponId === 'furnace' || e.weaponId === 'torch' || e.weaponId === 'spritz') {
          // cone ticks: the flame / spray licking the module it lands on (no metal sparks)
          const fire = e.weaponId !== 'spritz';
          for (let i = 0; i < 2; i++) {
            const q = p.clone().add(randDir().multiplyScalar(0.45));
            if (fire) this.P({ pos: q, vel: V(0, 2, 0), c0: col('#ffcf5a', 2), c1: col('#ff5a1a', 1.2), life: 0.3, size0: 0.4, size1: 0.9, shape: PUFF, drag: 2 });
            else this.P({ pos: q, vel: randDir().multiplyScalar(2), c0: col('#a8ffe8', 1.6), c1: col('#4ad8b0'), life: 0.35, size0: 0.15, size1: 0.1, shape: FLAKE, gravity: 9 });
          }
          if (e.targetId === localId) this.addShake(Math.min(0.12, e.amount / 80));
          break;
        }
        const src = e.sourceId !== null ? world.getRobot(e.sourceId) : undefined;
        const dir = src ? p.clone().sub(V(src.pos[0], p.y, src.pos[2])).normalize().negate() : undefined;
        this.hitSparks(p, e.amount, dir);
        if (e.targetId === localId) this.addShake(Math.min(0.3, e.amount / 80));
        if (e.sourceId === localId && e.amount >= 25) this.addShake(0.06);
        break;
      }
      case 'moduleDestroyed': {
        const p = v3(e.pos);
        const big = e.slot === 'body';
        this.P({ pos: p, c0: col('#fff0b0', 2.4), life: 0.12, size0: 1, size1: 2.2, shape: STAR }, true);
        this.P({ pos: p, c0: col('#ffb24a', 1.6), life: 0.3, size0: 0.4, size1: 2.6, shape: RING }, true);
        this.sparks(p, 26, 13, '#ffcf6a', V(0, 1, 0), 1.3, 0.1);
        this.puffs(p, 6, col('#ff9a3a', 1.4), SMOKE_DARK, 0.7, 2, 1.5, 1.4);
        const r = world.getRobot(e.robotId);
        this.debris(p, big ? 4 : 7, this.groundBelow(p), r ? (r.loadout.paint?.[e.slot] ?? r.loadout.paint?.['all'] ?? '#8a8478') : '#8a8478', 2, true);
        this.addShake(0.12, p, 25);
        if (r && r.lastAttacker === localId && this.camDist(p) < 30) this.hitStop = Math.max(this.hitStop, 0.04);
        break;
      }
      case 'juryRigged': {
        const r = world.getRobot(e.robotId);
        if (r) this.sparks(V(r.pos[0], r.pos[1] + 0.5, r.pos[2]), 16, 6, '#ffe08a', V(0, 1, 0), 1.2);
        break;
      }
      case 'robotDestroyed': {
        const p = v3(e.pos);
        p.y += 1;
        this.explosionAt(p, 2, 'robot');
        this.puffs(p, 6, col('#ff8a2a', 1.6), SMOKE_DARK, 0.9, 2, 2, 1.6, 0.75);
        const r = world.getRobot(e.robotId);
        this.debris(p, 10, this.groundBelow(p), r ? (r.loadout.paint?.['all'] ?? '#8a8478') : '#8a8478', 4, true);
        this.wrecks.set(e.robotId, this.time);
        this.addShake(0.45, p, 40);
        if (this.camDist(p) < 25) this.hitStop = Math.max(this.hitStop, 0.07);
        break;
      }
      case 'deviceUsed': {
        const p = v3(e.pos);
        const c = DEVICE_FX[e.deviceId] ?? '#ffe08a';
        if (e.deviceId === 'ping') {
          this.rings.spawn([p.x, p.y, p.z], col(c, 1.2), 0.9, 1.6, 1, 46, PINGWAVE);
          this.rings.spawn([p.x, p.y, p.z], col(c, 1.4), 1, 0.6, 0.5, 8, SHOCK);
          this.P({ pos: V(p.x, p.y + 1.5, p.z), c0: col(c, 1.6), life: 0.5, size0: 1, size1: 6, shape: RING }, true);
        } else if (e.deviceId === 'veil') {
          this.shimmer(V(p.x, p.y + 1.2, p.z), c, 30, 1.4);
        } else if (e.deviceId.endsWith('mine')) {
          this.puffs(p, 6, DUST, col('#8a7c6a'), 0.5, 1.4, 0.4, 0.8, 0.8);
          this.mineDust.push({ pos: p, until: this.time + 1.5, color: col(c) });
        } else if (e.deviceId === 'bulkhead') {
          const r = world.getRobot(e.robotId);
          const yaw = r ? r.aimYaw : 0;
          const side = V(Math.cos(yaw), 0, -Math.sin(yaw));
          for (let i = -6; i <= 6; i++) {
            const q = p.clone().addScaledVector(side, i * 0.5);
            this.P({ pos: q.add(V(0, rnd(0.3, 2.6), 0)), vel: V(0, 1, 0), c0: col(c, 1.8), life: rnd(0.4, 0.8), size0: 0.4, size1: 0.1, shape: GLOW }, true);
          }
          this.rings.spawn([p.x, p.y, p.z], col(c, 1.2), 1, 0.5, 0.5, 4, SHOCK);
        } else {
          // turrets: deploy pop
          this.puffs(p, 5, SMOKE_LIGHT, SMOKE_GREY, 0.5, 1.5, 0.6, 0.8, 0.8);
          this.sparks(V(p.x, p.y + 0.5, p.z), 10, 5, c, V(0, 1, 0), 1.1);
          this.rings.spawn([p.x, p.y, p.z], col(c, 1.2), 1, 0.4, 0.3, 2.5, SHOCK);
        }
        break;
      }
      case 'turretActivated': {
        const p = v3(e.pos);
        const c = DEVICE_FX[e.deviceId] ?? '#ffd257';
        this.P({ pos: V(p.x, p.y + 1, p.z), c0: col(c, 1.8), life: 0.35, size0: 0.3, size1: 2, shape: RING }, true);
        break;
      }
      case 'mineArmed': {
        const p = v3(e.pos);
        this.puffs(p, 3, DUST, col('#8a7c6a'), 0.35, 0.8, 0.2, 0.6, 0.6);
        break;
      }
      case 'mineTriggered': {
        const p = v3(e.pos);
        if (e.deviceId === 'drainmine') {
          this.rings.spawn([p.x, p.y, p.z], col('#4ab8ff', 1.5), 1, 0.6, 0.5, 10, SHOCK);
          this.P({ pos: V(p.x, p.y + 0.6, p.z), c0: col('#8fe0ff', 2), life: 0.2, size0: 1, size1: 3, shape: STAR }, true);
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            this.streaks.spawn(V(p.x, p.y + 0.5, p.z), V(p.x + Math.cos(a) * 4.5, p.y + 0.4, p.z + Math.sin(a) * 4.5), col('#6ad8ff', 1.6), 0.08, 0.25, ZAP);
          }
        } else if (e.deviceId === 'tarmine') {
          this.rings.spawn([p.x, p.y, p.z], col('#9a6aff', 1.2), 1, 0.6, 0.5, 10, SHOCK);
          this.scorch.spawn([p.x, p.y, p.z], col('#2a1e3a'), 0.9, 8, 3.5, 4.5, SPLAT);
          for (let i = 0, k = this.n(14); i < k; i++) {
            const d = randDir().multiplyScalar(rnd(3, 7));
            d.y = Math.abs(d.y) * 2 + 3;
            this.P({ pos: V(p.x, p.y + 0.3, p.z), vel: d, c0: col('#3a2a55'), c1: col('#1e1530'), life: rnd(0.6, 1), size0: 0.3, size1: 0.2, shape: PUFF, gravity: 14 });
          }
        } else {
          this.P({ pos: V(p.x, p.y + 0.3, p.z), c0: col('#ff5a3a', 2), life: 0.12, size0: 0.6, size1: 1.6, shape: STAR }, true);
        }
        break;
      }
      case 'deviceDamaged': {
        const p = v3(e.pos);
        if (e.deviceId === 'bulkhead') {
          this.P({ pos: p, c0: col('#7dffc0', 1.8), life: 0.35, size0: 0.2, size1: 1.6, shape: RING }, true);
          this.P({ pos: p, c0: col('#bfffe4', 1.6), life: 0.15, size0: 0.4, size1: 0.8, shape: GLOW }, true);
        } else this.sparks(p, 5, 5, '#ffcf6a');
        break;
      }
      case 'deviceExpired': {
        const p = v3(e.pos);
        if (e.destroyed) {
          this.fireball(V(p.x, p.y + 0.5, p.z), 0.9, boomLook('lob'));
          this.debris(p, 5, p.y, '#5a5650', 1.5);
        } else {
          this.puffs(p, 4, SMOKE_LIGHT, SMOKE_GREY, 0.5, 1, 0.5, 0.8, 0.6);
          if (e.deviceId === 'bulkhead') this.shimmer(V(p.x, p.y + 1.4, p.z), '#7dffc0', 14, 2);
        }
        break;
      }
      case 'pickupSpawned': {
        const p = v3(e.pos);
        const c = PICKUP_FX[e.kind] ?? '#ffffff';
        this.rings.spawn([p.x, p.y, p.z], col(c, 1.3), 1, 0.7, 0.3, 2.2, SHOCK);
        for (let i = 0, k = this.n(12); i < k; i++) {
          const a = Math.random() * Math.PI * 2;
          this.P({ pos: V(p.x + Math.cos(a) * 0.7, p.y + 0.1, p.z + Math.sin(a) * 0.7), vel: V(0, rnd(2, 4), 0), c0: col(c, 2), life: rnd(0.5, 0.9), size0: 0.12, size1: 0.04, shape: SPARK, drag: 1 }, true);
        }
        break;
      }
      case 'pickupTaken': {
        const p = v3(e.pos);
        const c = PICKUP_FX[e.kind] ?? '#ffffff';
        this.P({ pos: V(p.x, p.y + 0.8, p.z), c0: col(c, 2.2), life: 0.15, size0: 0.8, size1: 2.2, shape: STAR }, true);
        this.P({ pos: V(p.x, p.y + 0.8, p.z), c0: col(c, 1.6), life: 0.4, size0: 0.4, size1: 3, shape: RING }, true);
        this.rings.spawn([p.x, p.y, p.z], col(c, 1.3), 1, 0.5, 0.4, 3, SHOCK);
        const r = world.getRobot(e.robotId);
        const at = r ? V(r.pos[0], r.pos[1] + 1, r.pos[2]) : p;
        for (let i = 0, k = this.n(18); i < k; i++) {
          const d = randDir().multiplyScalar(rnd(1, 2.5));
          d.y = Math.abs(d.y) + 1.5;
          this.P({ pos: at, vel: d, c0: col(c, 2), life: rnd(0.5, 0.9), size0: 0.14, size1: 0.05, shape: SPARK, drag: 2, gravity: -1 }, true);
        }
        if (e.kind === 'speed' && r) this.follows.push({ robotId: r.id, until: this.time + 8, kind: 'speed' });
        break;
      }
      case 'robotRepaired': {
        const p = v3(e.pos);
        for (let i = 0, k = this.n(16); i < k; i++) {
          this.P({ pos: p.clone().add(randDir().multiplyScalar(0.8)), vel: V(0, rnd(1.5, 3), 0), c0: col('#7dff8a', 2), life: rnd(0.6, 1), size0: 0.25, size1: 0.05, shape: STAR }, true);
        }
        break;
      }
      case 'statusApplied': {
        const p = v3(e.pos);
        const r = world.getRobot(e.robotId);
        const at = r ? V(r.pos[0], r.pos[1] + 1.2, r.pos[2]) : p;
        if (e.kind === 'drain') {
          this.sparks(at, 16, 6, '#6ad8ff');
          for (let i = 0; i < 3; i++) this.streaks.spawn(at, at.clone().add(randDir().multiplyScalar(1.5)), col('#6ad8ff', 1.6), 0.06, 0.2, ZAP);
        } else if (e.kind === 'tar') this.puffs(at, 5, col('#3a2a55'), col('#1e1530'), 0.5, 1, -0.5, 0.8);
        else if (e.kind === 'veil') this.shimmer(at, '#c4b8ff', 24, 1.2);
        else if (e.kind === 'speed' && r && !this.follows.some((f) => f.robotId === r.id && f.kind === 'speed')) this.follows.push({ robotId: r.id, until: this.time + e.duration, kind: 'speed' });
        break;
      }
      case 'veilEnded':
        this.shimmer(V(e.pos[0], e.pos[1] + 1.2, e.pos[2]), '#c4b8ff', 20, 1.2);
        break;
      case 'jumpPadLaunch': {
        const p = v3(e.from);
        this.rings.spawn([p.x, p.y, p.z], col('#8ff0ff', 1.4), 1, 0.5, 0.5, 4, SHOCK);
        this.puffs(p, 8, DUST, col('#8a7c6a'), 0.6, 2.5, 0.3, 0.7, 0.7);
        for (let i = 0, k = this.n(14); i < k; i++) {
          const a = Math.random() * Math.PI * 2;
          this.P({ pos: V(p.x + Math.cos(a) * 1.1, p.y + 0.1, p.z + Math.sin(a) * 1.1), vel: V(0, rnd(8, 14), 0), c0: col('#bff8ff', 2), life: rnd(0.25, 0.45), size0: 0.1, size1: 0.05, shape: SPARK, drag: 2 }, true);
        }
        this.follows.push({ robotId: e.robotId, until: this.time + e.flightTime, kind: 'jump' });
        break;
      }
      case 'elevatorDeparted': {
        const p = v3(e.pos);
        this.puffs(p, 5, SMOKE_LIGHT, SMOKE_GREY, 0.6, 2, 0.4, 0.9, 0.5);
        this.sparks(p, 8, 4, '#ffd27a');
        break;
      }
      case 'propDamaged':
        this.sparks(v3(e.pos), 4 + e.amount / 6, 5, '#e8c890');
        break;
      case 'propDestroyed': {
        const p = v3(e.pos);
        const wood = /crate|box|wood/i.test(e.kind);
        this.puffs(p, 8, wood ? DUST : SMOKE_GREY, col('#8a7c6a'), 0.9, 2, 0.8, 1.2, 0.8);
        this.debris(p, wood ? 12 : 8, this.groundBelow(p), wood ? '#a87a44' : '#b84a3a', 2.5);
        for (let i = 0, k = this.n(12); i < k; i++) {
          this.P({ pos: p, vel: randDir().multiplyScalar(rnd(3, 7)).add(V(0, 3, 0)), c0: col(wood ? '#c89a5a' : '#8a8a8a'), life: rnd(0.6, 1.1), size0: 0.12, size1: 0.1, shape: FLAKE, gravity: 15, drag: 0.5 });
        }
        break;
      }
      default:
        break;
    }
  }

  private impact(p: THREE.Vector3, dir: THREE.Vector3, kind: string, size: number, hit: boolean, color: string): void {
    const back = dir.clone().negate();
    if (kind === 'zap') {
      this.P({ pos: p, c0: col(color, 2), life: 0.12, size0: 0.4 * size, size1: 0.9 * size, shape: STAR }, true);
      this.sparks(p, 8, 7, color, back, 1.3, 0.06);
      return;
    }
    if (kind === 'ring' || kind === 'pierce') {
      this.P({ pos: p, c0: col(color, 1.8), life: 0.3, size0: 0.2, size1: 1.4 * size, shape: RING }, true);
      this.P({ pos: p, c0: col(color, 2), life: 0.09, size0: 0.5 * size, size1: 1 * size, shape: STAR }, true);
      this.sparks(p, 6 * size, 8, color, back, 0.9);
      if (!hit) this.puffs(p, 2, DUST, col('#8a7c6a'), 0.35 * size, 1, 0.4, 0.6, 0.7);
      return;
    }
    // bullets and pellets
    if (!hit) {
      this.P({ pos: p, c0: col('#ffe8a0', 1.6), life: 0.05, size0: 0.25 * size, size1: 0.45 * size, shape: STAR }, true);
      this.sparks(p, 3 * size, 6, '#ffd27a', back, 1.2, 0.05);
      if (Math.random() < 0.3 * this.q) this.P({ pos: p, vel: back.multiplyScalar(0.8).add(V(0, 0.6, 0)), c0: DUST, c1: col('#8a7c6a'), alpha: 0.5, life: 0.6, size0: 0.15 * size, size1: 0.45 * size, shape: PUFF, drag: 2 });
    }
  }

  private shimmer(p: THREE.Vector3, color: string, n: number, radius: number): void {
    for (let i = 0, k = this.n(n); i < k; i++) {
      const o = randDir().multiplyScalar(radius * Math.sqrt(Math.random()));
      this.P({ pos: p.clone().add(o), vel: o.clone().multiplyScalar(0.6).add(V(0, 0.4, 0)), c0: col(color, 1.8), life: rnd(0.4, 0.9), size0: 0.22, size1: 0.02, shape: STAR }, true);
    }
  }

  // ------------------------------------------------------------------ Stage 7 helpers

  /**
   * Where a round visibly leaves the gun: the robot model's muzzle nearest to the sim's muzzle
   * (so Twin's two barrels each flash at their own barrel, and the flash sits on the drawn gun
   * even when the arm is pitched). `weapon` null = search every weapon (projectile spawns).
   */
  private modelMuzzle(robotId: RobotId, weapon: number | null, simFrom: Vec3): THREE.Vector3 {
    const p = v3(simFrom);
    const view = this.ctx?.views?.get(robotId);
    if (!view?.muzzleWorld) return p;
    let best: THREE.Vector3 | null = null;
    let bd = 1.2 * 1.2;
    const list = weapon === null ? [0, 1, 2, 3] : [weapon];
    for (const i of list) {
      const n = view.muzzleCount ? view.muzzleCount(i) : 1;
      for (let j = 0; j < n; j++) {
        const m = view.muzzleWorld(i, this.tmp2, j);
        const d = m.distanceToSquared(p);
        if (d < bd) {
          bd = d;
          best = (best ?? V()).copy(m);
        }
      }
    }
    return best ?? p;
  }

  private isBomblet(id: number, world: World): boolean {
    if (this.bomblets.has(id)) return true;
    const pr = world.projectiles.find((x) => x.id === id);
    return !!pr && pr.weaponId === 'scatterpack' && pr.fuse !== undefined;
  }

  /** A brass casing kicked out to the right of the gun (Churn, Stitch). */
  private casing(muzzle: THREE.Vector3, dir: THREE.Vector3, size: number): void {
    if (Math.random() > 0.85 * this.q + 0.15) return;
    const right = V(dir.z, 0, -dir.x).normalize();
    const pos = muzzle.clone().addScaledVector(dir, -0.45).add(V(0, 0.05, 0));
    const vel = right.multiplyScalar(rnd(1.8, 3)).add(V(0, rnd(1.8, 3), 0)).addScaledVector(dir, rnd(-0.8, 0.2));
    this.P({ pos, vel, c0: BRASS, c1: col('#8a6420'), life: rnd(0.6, 0.9), size0: 0.07 * size, size1: 0.06 * size, shape: FLAKE, gravity: 15, drag: 0.4, rot: rnd(8, 16) });
  }

  /** Jagged lightning from a to b: a core + glow pass along a random zigzag, re-striking once. */
  private lightning(a: THREE.Vector3, b: THREE.Vector3, color: string, width: number, life: number, branch: boolean, delay = 0): void {
    const d = b.clone().sub(a);
    const len = d.length();
    if (len < 0.05) return;
    d.divideScalar(len);
    const up = Math.abs(d.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
    const s1 = V().crossVectors(d, up).normalize();
    const s2 = V().crossVectors(d, s1).normalize();
    const segs = Math.max(4, Math.min(14, Math.round(len / 1.1)));
    const jitter = Math.min(1.2, 0.2 + len * 0.05);
    const core = col(color, 1.9);
    const glow = col(color, 0.85);
    for (let strike = 0; strike < 2; strike++) {
      let prev = a;
      const t0 = delay + strike * life * 0.45;
      const lf = strike ? life * 0.7 : life;
      const pts: THREE.Vector3[] = [a];
      for (let k = 1; k <= segs; k++) {
        const f = k / segs;
        const q = a.clone().addScaledVector(d, len * f);
        if (k < segs) {
          const env = Math.sin(Math.PI * f);
          q.addScaledVector(s1, rnd(-1, 1) * jitter * env).addScaledVector(s2, rnd(-1, 1) * jitter * env);
        }
        this.streaks.spawn(prev, q, core, width, lf, FLICK, 0, t0);
        if (strike === 0) this.streaks.spawn(prev, q, glow, width * 4, lf * 0.85, FLICK, 0, t0);
        pts.push(q);
        prev = q;
      }
      if (branch && strike === 0 && segs >= 4 && Math.random() < 0.8) {
        // one short fork off a middle joint
        let p = pts[1 + Math.floor(Math.random() * (segs - 2))]!;
        const bd = d.clone().addScaledVector(s1, rnd(-0.9, 0.9)).addScaledVector(s2, rnd(-0.9, 0.9)).normalize();
        for (let k = 0; k < 2; k++) {
          const q = p.clone().addScaledVector(bd, len * rnd(0.06, 0.1)).addScaledVector(s1, rnd(-0.2, 0.2));
          this.streaks.spawn(p, q, core, width * 0.6, lf * 0.7, FLICK, 0, t0);
          p = q;
        }
      }
    }
  }

  /** Scatterpack bomblet: a small, tight pop — five in a row must read as a ripple, not a wall of rings. */
  private bombletBlast(p: THREE.Vector3): void {
    const ground = this.groundBelow(p);
    this.floorY = ground;
    const up = p.clone().add(V(0, 0.35, 0));
    this.P({ pos: up, c0: col('#fff4c0', 2.2), life: 0.07, size0: 0.7, size1: 1.2, shape: STAR }, true);
    this.P({ pos: up, c0: col('#ff9a3a', 1), life: 0.2, size0: 1, size1: 1.6, shape: GLOW, alpha: 0.35 }, true);
    for (let i = 0, k = this.n(5, 3); i < k; i++) {
      const d = randDir().multiplyScalar(rnd(1.5, 3));
      d.y = Math.abs(d.y) + 1;
      this.P({ pos: p, vel: d, c0: col('#fff0a0', 2.2), c1: col('#ff7a1a', 1.4), life: rnd(0.18, 0.3), size0: rnd(0.35, 0.55), size1: rnd(0.6, 0.85), shape: PUFF, drag: 5 });
    }
    for (let i = 0, k = this.n(4, 2); i < k; i++) {
      const d = randDir().multiplyScalar(rnd(0.5, 1.2));
      d.y = Math.abs(d.y) * 0.5 + rnd(0.8, 1.6);
      this.P({ pos: p, vel: d, c0: col('#6e655c'), c1: col('#5a524a'), alpha: 0.6, life: rnd(0.9, 1.4), size0: 0.4, size1: rnd(0.9, 1.2), shape: PUFF, drag: 1.6, gravity: -0.8, delay: 0.05 });
    }
    this.sparks(p, 8, 9, '#ffd890', V(0, 1, 0), 1.2, 0.07);
    if (p.y - ground < 1.2) {
      this.scorch.spawn([p.x, ground, p.z], col('#2a2018'), 0.5, 7, 0.9, 1, SCORCH);
      this.rings.spawn([p.x, ground, p.z], col('#fff2b0', 0.8), 0.6, 0.3, 0.4, 2.2, SHOCK);
    }
    this.floorY = -1e5;
    this.addShake(0.06, p, 20);
  }

  /** Kinetic impact (Slugger, Skipper): hard flash, a ring, sparks, chips and a dust kick. */
  private punch(p: THREE.Vector3, look: ReturnType<typeof boomLook>, s: number): void {
    this.P({ pos: p, c0: col(look.core, 2.4), life: 0.08, size0: 0.6 * s, size1: 1.2 * s, shape: STAR }, true);
    this.P({ pos: p, c0: col(look.fire, 1.5), life: 0.28, size0: 0.2, size1: 2 * s, shape: RING }, true);
    this.P({ pos: p, c0: col(look.fire, 1), life: 0.16, size0: 0.8 * s, size1: 1.4 * s, shape: GLOW, alpha: 0.45 }, true);
    this.sparks(p, 16 * s, 12 * s, look.sparks, undefined, 1, 0.07);
    for (let i = 0, k = this.n(8 * s); i < k; i++) {
      this.P({ pos: p, vel: randDir().multiplyScalar(rnd(3, 7)).add(V(0, 3, 0)), c0: col('#55504a'), life: rnd(0.5, 0.9), size0: 0.09, size1: 0.07, shape: FLAKE, gravity: 16, drag: 0.6, rot: rnd(4, 10) });
    }
    const ground = this.groundBelow(p);
    this.floorY = ground;
    this.puffs(p, 3 * s, DUST, col('#8a7c6a'), 0.5 * s, 1.4 * s, 0.5, 0.8, 0.6);
    this.floorY = -1e5;
    if (look.debris) this.debris(p, look.debris, ground, '#4a4440', s);
    this.addShake(0.1 * s, p, 18);
  }

  /** Thumper: where the shell will come down, as a thin closing ring (own shells, or incoming nearby). */
  private landingMarker(from: Vec3, vel: Vec3, gravity: number, robotId: RobotId, weaponId: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const own = robotId === ctx.localId;
    const shooter = ctx.world.getRobot(robotId);
    const me = ctx.world.getRobot(ctx.localId);
    const friendly = !!shooter && !!me && shooter.team === me.team;
    const p: [number, number, number] = [from[0], from[1], from[2]];
    const v: [number, number, number] = [vel[0], vel[1], vel[2]];
    const dt = 1 / 30;
    let t = 0;
    let hitAt: Vec3 | null = null;
    for (; t < 6; t += dt) {
      v[1] -= gravity * dt;
      const sp = Math.hypot(v[0], v[1], v[2]) || 1;
      const step = sp * dt;
      const dir: Vec3 = [v[0] / sp, v[1] / sp, v[2] / sp];
      let hit = null;
      try {
        hit = ctx.world.physics.raycast(p, dir, step, MASK_MAP_ONLY);
      } catch {
        return;
      }
      if (hit) {
        hitAt = hit.point;
        t += (hit.distance / step) * dt;
        break;
      }
      p[0] += dir[0] * step;
      p[1] += dir[1] * step;
      p[2] += dir[2] * step;
      if (p[1] < -10) return;
    }
    if (!hitAt) return;
    if (!own && this.camDist(hitAt) > (friendly ? 30 : 45)) return;
    let radius = 3.5;
    try {
      radius = shooter?.weaponStats(shooter.weapons.findIndex((_, i) => shooter.weaponStats(i)?.barrel.id === weaponId))?.splashRadius || 3.5;
    } catch {
      /* keep default */
    }
    const size = radius / 0.45;
    const c = own ? col('#ffd257', 1.1) : friendly ? col('#9fd8ff', 0.8) : col('#ff6a55', 1);
    this.rings.spawn(hitAt, c, own ? 0.75 : 0.5, Math.max(0.3, t), size * 1.35, size, MARK);
  }

  private updateBeams(dt: number): void {
    const ctx = this.ctx!;
    const pool = this.beamPool;
    pool.begin(this.time);
    for (const r of ctx.world.robots) {
      for (let i = 0; i < r.weapons.length; i++) {
        const w = r.weapons[i];
        if (!w) continue;
        const key = r.id * 8 + i;
        let b = this.beamFx.get(key);
        const on = r.alive && w.mounted && !!w.beamOn && !!w.beamEnd;
        if (!on && !b) continue;
        if (on) {
          const view = ctx.views?.get(r.id);
          const from = view?.muzzleWorld ? view.muzzleWorld(i, this.tmp, 0) : this.tmp.copy(v3(muzzlePos(r, i)));
          const to = this.tmp2.set(w.beamEnd![0], w.beamEnd![1], w.beamEnd![2]);
          if (!b) {
            b = { from: from.clone(), to: to.clone(), level: 0, on: true, seed: Math.random() * 10, lastScorch: V(1e5, 0, 0), ground: -1e5, groundAt: -1 };
            this.beamFx.set(key, b);
          }
          b.on = true;
          b.from.copy(from);
          // remote robots' end points arrive at snapshot rate: ease towards them
          b.to.lerp(to, b.level === 0 ? 1 : 1 - Math.exp(-dt * 35));
          b.level = Math.min(1, b.level + dt / 0.06);
          this.beamImpact(b, r.id === ctx.localId, dt, key);
        } else {
          b!.on = false;
          b!.level -= dt / 0.12;
          if (b!.level <= 0) {
            this.beamFx.delete(key);
            continue;
          }
        }
        b = b!;
        const len = b.from.distanceTo(b.to);
        pool.push(b.from, b.to, SUN_CORE, 0.3, b.level, b.seed);
        // lens glow
        this.P({ pos: b.from, c0: SUN_GLOW, life: 0.05, size0: 0.55 * b.level, size1: 0.6 * b.level, shape: GLOW, alpha: 0.7 }, true);
        void len;
      }
    }
    pool.end();
  }

  private beamImpact(b: BeamFx, own: boolean, dt: number, key: number): void {
    const p = b.to;
    const back = b.from.clone().sub(p).normalize();
    // hot spot
    this.P({ pos: p.clone().addScaledVector(back, 0.08), c0: col('#ffd890', 1.8), life: 0.05, size0: rnd(0.55, 0.75), size1: 0.5, shape: GLOW, alpha: 0.85 }, true);
    // heat shimmer: faint warm wisps rising and wavering off the impact
    for (let k = this.due(`bh${key}`, 16, dt); k > 0; k--) {
      this.P({ pos: p.clone().add(V(rnd(-0.15, 0.15), 0.05, rnd(-0.15, 0.15))), vel: V(rnd(-0.4, 0.4), rnd(1.2, 2), rnd(-0.4, 0.4)), c0: col('#ffc890', 0.55), c1: col('#7a5030', 0.15), alpha: 0.22, life: rnd(0.45, 0.7), size0: 0.18, size1: rnd(0.6, 0.9), shape: PUFF, drag: 1.4, gravity: -1.2, rot: rnd(-3, 3) }, true);
    }
    // spitting sparks / molten drops
    for (let k = this.due(`bs${key}`, own ? 10 : 14, dt); k > 0; k--) {
      this.P({ pos: p, vel: coneDir(back, 1.1).multiplyScalar(rnd(2, 5)), c0: col('#ffd27a', 2), c1: col('#ff6a2a', 0.8), life: rnd(0.25, 0.45), size0: 0.05, size1: 0.03, shape: SPARK, drag: 1.5, gravity: 12 }, true);
    }
    // burning smoke
    for (let k = this.due(`bk${key}`, 4, dt); k > 0; k--) {
      this.P({ pos: p, vel: V(rnd(-0.3, 0.3), rnd(1, 1.8), rnd(-0.3, 0.3)), c0: SMOKE_GREY, c1: SMOKE_DARK, alpha: 0.4, life: rnd(1, 1.5), size0: 0.2, size1: 0.8, shape: PUFF, drag: 1, gravity: -0.6 });
    }
    // scorch decal where the beam drags across the ground (not on walls / robots)
    if (this.time - b.groundAt > 0.2) {
      b.ground = this.groundBelow(p);
      b.groundAt = this.time;
      if (Math.abs(p.y - b.ground) < 0.3 && b.lastScorch.distanceToSquared(p) > 0.3 * 0.3) {
        b.lastScorch.copy(p);
        const snow = /frost|ice|snow/i.test(this.ctx?.world.map.theme ?? '');
        this.scorch.spawn([p.x, b.ground, p.z], col(snow ? '#4a4e56' : '#24180e'), 0.55, 7, 0.35, 0.42, SCORCH);
        this.rings.spawn([p.x, b.ground, p.z], col('#ff7a2a', 0.9), 0.5, 0.9, 0.2, 0.55, SPLAT);
      }
    }
  }

  /** Stage 7 frames: track / drum dust, lift-fan wash, prop wash, thruster flames, stack smoke. */
  private frameEmitters(r: Robot, anchors: THREE.Object3D[], dt: number): void {
    const hover = r.frameDef.type === 'hover';
    const frame = r.loadout.chassis.frame;
    const snow = /frost|ice|snow/i.test(this.ctx?.world.map.theme ?? '');
    const dust = snow ? col('#eef2f6') : DUST;
    const dust1 = snow ? col('#c8d0d8') : col('#8a7c6a');
    const groundY = r.pos[1];
    const onWater = !!this.zoneAt(r.pos);
    for (const [j, a] of anchors.entries()) {
      const I = Math.max(0, Math.min(1, Number(a.userData.intensity) || 0));
      if (I < 0.04) continue;
      const kind = a.userData.fx as string;
      const key = `fa${r.id}_${j}`;
      a.getWorldPosition(this.tmp);
      const fwd = a.getWorldDirection(this.tmp2).setY(0).normalize();
      if (kind === 'dust') {
        if (onWater) continue; // the water wake covers it
        if (hover) {
          // lift-fan wash: dust blown out radially under the skirt
          const reach = frame === 'raft' ? 1.6 : 1.1;
          for (let k = this.due(key, 6 + 16 * I, dt); k > 0; k--) {
            const ang = Math.random() * Math.PI * 2;
            const out = V(Math.cos(ang), 0, Math.sin(ang));
            const pos = V(this.tmp.x, groundY + 0.08, this.tmp.z).addScaledVector(out, reach * rnd(0.7, 1));
            this.P({ pos, vel: out.multiplyScalar(rnd(2, 4)).add(V(0, rnd(0.2, 0.6), 0)), c0: dust, c1: dust1, alpha: 0.32, life: rnd(0.5, 0.8), size0: 0.18, size1: 0.6, shape: PUFF, drag: 3, floor: groundY });
          }
          if (this.due(`${key}r`, 0.8 + 1.5 * I, dt) > 0) this.rings.spawn([this.tmp.x, groundY, this.tmp.z], dust.clone().multiplyScalar(0.35), 0.35, 0.9, reach, reach * 2.2, RIPPLE);
        } else {
          // tracks / balloon drums kicking dust and grit behind
          if (!r.grounded) continue;
          const big = frame === 'roller';
          for (let k = this.due(key, (big ? 6 : 5) + (big ? 18 : 14) * I, dt); k > 0; k--) {
            const vel = fwd.clone().multiplyScalar(-rnd(0.8, 2) * I).add(V(rnd(-0.5, 0.5), rnd(0.4, 1.2), rnd(-0.5, 0.5)));
            this.P({ pos: V(this.tmp.x + rnd(-0.15, 0.15), groundY + 0.06, this.tmp.z + rnd(-0.15, 0.15)), vel, c0: dust, c1: dust1, alpha: 0.42 * (0.5 + I * 0.5), life: rnd(0.6, 1), size0: big ? 0.22 : 0.16, size1: big ? 0.85 : 0.6, shape: PUFF, drag: 2.2, gravity: -0.2, floor: groundY });
          }
          if (I > 0.4 && Math.random() < dt * 8 * I * this.q) {
            this.P({ pos: V(this.tmp.x, groundY + 0.1, this.tmp.z), vel: fwd.clone().multiplyScalar(-rnd(1, 2.5)).add(V(rnd(-0.6, 0.6), rnd(1.5, 3), rnd(-0.6, 0.6))), c0: dust1.clone().multiplyScalar(0.6), life: rnd(0.4, 0.7), size0: 0.06, size1: 0.05, shape: FLAKE, gravity: 14, rot: rnd(4, 10) });
          }
        }
      } else if (kind === 'thrust') {
        const back = fwd.clone().negate();
        if (frame === 'raft') {
          // thruster flames: short hot cone, blue-white core to orange, plus a heat glow
          for (let k = this.due(key, 18 + 36 * I, dt); k > 0; k--) {
            const vel = coneDir(back, 0.18).multiplyScalar(rnd(3, 6) * (0.5 + I));
            this.P({ pos: this.tmp.clone(), vel, c0: col('#fff2c0', 2), c1: col('#ff6a1a', 1.1), alpha: 0.9, life: rnd(0.1, 0.18), size0: 0.26 + 0.12 * I, size1: 0.08, shape: PUFF, drag: 2 }, true);
          }
          this.P({ pos: this.tmp.clone().addScaledVector(back, 0.12), c0: col('#ffb060', 1.2), life: 0.05, size0: 0.5 + 0.3 * I, size1: 0.5, shape: GLOW, alpha: 0.55 }, true);
          if (I > 0.5) for (let k = this.due(`${key}s`, 4 * I, dt); k > 0; k--) this.P({ pos: this.tmp.clone().addScaledVector(back, 0.5), vel: back.clone().multiplyScalar(2).add(V(0, 0.6, 0)), c0: SMOKE_LIGHT, c1: SMOKE_GREY, alpha: 0.25, life: 0.8, size0: 0.25, size1: 0.8, shape: PUFF, drag: 2 });
        } else {
          // prop wash: pale air streaks thrown back, dust skimmed off the ground behind
          for (let k = this.due(key, 6 + 14 * I, dt); k > 0; k--) {
            const vel = coneDir(back, 0.25).multiplyScalar(rnd(4, 7) * (0.4 + I));
            this.P({ pos: this.tmp.clone().add(randDir().multiplyScalar(0.25)), vel, c0: col('#f2efe6'), c1: col('#cfc8bc'), alpha: 0.14 + 0.1 * I, life: rnd(0.3, 0.5), size0: 0.15, size1: 0.55, shape: PUFF, drag: 3.5 });
          }
          if (!onWater && I > 0.25) for (let k = this.due(`${key}g`, 8 * I, dt); k > 0; k--) {
            const pos = V(this.tmp.x, groundY + 0.06, this.tmp.z).addScaledVector(back, rnd(0.6, 1.6));
            this.P({ pos, vel: back.clone().multiplyScalar(rnd(2, 3.5)).add(V(rnd(-0.4, 0.4), 0.4, rnd(-0.4, 0.4))), c0: dust, c1: dust1, alpha: 0.3, life: 0.7, size0: 0.2, size1: 0.7, shape: PUFF, drag: 2.5, floor: groundY });
          }
        }
      } else if (kind === 'exhaust') {
        // smoke-stack puffs: little chuffs that get darker and faster with the throttle
        for (let k = this.due(key, 2 + 9 * I, dt); k > 0; k--) {
          const vel = V(rnd(-0.2, 0.2), rnd(1.4, 2.4) + I, rnd(-0.2, 0.2)).addScaledVector(fwd, -0.6 * I);
          const c0 = SMOKE_GREY.clone().lerp(SMOKE_DARK, I * 0.6);
          this.P({ pos: this.tmp.clone(), vel, c0, c1: SMOKE_LIGHT.clone().multiplyScalar(0.8), alpha: 0.45 + 0.25 * I, life: rnd(0.9, 1.4), size0: 0.12, size1: 0.55 + 0.35 * I, shape: PUFF, drag: 1.3, gravity: -0.5 });
        }
      }
    }
  }

  // ------------------------------------------------------------------ per-frame

  /** How many emissions are due for `key` at `rate`/s. */
  private due(key: string, rate: number, dt: number): number {
    const a = (this.acc.get(key) ?? Math.random()) + rate * dt * this.q;
    const n = Math.floor(a);
    this.acc.set(key, a - n);
    return n;
  }

  private emitters(dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const world = ctx.world;
    // projectiles
    const seen = new Set<number>();
    for (const pr of world.projectiles) {
      seen.add(pr.id);
      const bomblet = pr.weaponId === 'scatterpack' && (pr.fuse !== undefined || this.bomblets.has(pr.id));
      const L = projectileLook(bomblet ? 'bomblet' : pr.weaponId);
      const p = V(pr.pos[0], pr.pos[1], pr.pos[2]);
      const last = this.projLast.get(pr.id);
      if (bomblet) {
        // ticking fuse: the glow blinks faster as it runs out
        const age = pr.age ?? 0;
        const on = Math.sin(age * (10 + age * 26)) > -0.2;
        this.P({ pos: p, c0: col(on ? '#ffe08a' : '#ff8a3a', on ? 2 : 1.1), life: 0.05, size0: L.head * (on ? 1.6 : 1), size1: L.head, shape: GLOW }, true);
      } else this.P({ pos: p, c0: col(L.color, 2), life: 0.06, size0: L.head * 1.6, size1: L.head * 1.2, shape: GLOW }, true);
      if (last && (L.trail === 'tracer' || L.trail === 'skip')) {
        // Slugger: one long, hot streak; Skipper: a thinner streak that lingers so the bounce path reads
        const slug = L.trail === 'tracer';
        if (last.distanceToSquared(p) < 40 * 40) {
          this.streaks.spawn(last, p, col(L.color, slug ? 1.7 : 1.5), slug ? 0.13 : 0.07, slug ? 0.2 : 0.45, BEAM);
          if (slug) this.streaks.spawn(last, p, col(L.color, 0.6), 0.32, 0.12, BEAM);
          const dist = last.distanceTo(p);
          const step = (slug ? 1.6 : 1.2) / this.q;
          for (let s = Math.random() * step; s < dist; s += step) {
            const q = last.clone().lerp(p, s / Math.max(dist, 1e-4));
            this.P({ pos: q, vel: randDir().multiplyScalar(0.2), c0: SMOKE_LIGHT, c1: SMOKE_GREY, alpha: slug ? 0.22 : 0.16, life: rnd(0.5, 0.8), size0: 0.08, size1: 0.35, shape: PUFF, drag: 1, gravity: -0.3 });
          }
        }
      } else if (last && L.trail === 'bomblet') {
        const dist = last.distanceTo(p);
        for (let s = 0; s < dist; s += 0.3 / this.q) {
          const q = last.clone().lerp(p, s / Math.max(dist, 1e-4));
          this.P({ pos: q, c0: col('#ffc46a', 1.6), life: 0.18, size0: 0.12, size1: 0.02, shape: GLOW }, true);
          if (Math.random() < 0.35) this.P({ pos: q, vel: randDir().multiplyScalar(0.3), c0: SMOKE_LIGHT, c1: SMOKE_GREY, alpha: 0.3, life: 0.5, size0: 0.06, size1: 0.25, shape: PUFF, drag: 1.5 });
        }
      } else if (last) {
        const dist = last.distanceTo(p);
        const step = (L.trail === 'smoke' ? 0.35 : 0.5) / this.q;
        for (let s = 0; s < dist; s += step) {
          const q = last.clone().lerp(p, s / Math.max(dist, 1e-4));
          if (L.trail === 'smoke') {
            this.P({ pos: q, vel: randDir().multiplyScalar(0.3), c0: col(L.smoke), c1: SMOKE_GREY, alpha: 0.6, life: rnd(0.6, 1.1), size0: L.head * 0.3, size1: L.head * 1.1, shape: PUFF, drag: 1.5, gravity: -0.4 });
            this.P({ pos: q, c0: col(L.color, 2), c1: col(L.color, 1.2), life: 0.12, size0: L.head * 0.7, size1: L.head * 0.3, shape: PUFF });
          } else if (L.trail === 'fizz') {
            this.P({ pos: q.add(randDir().multiplyScalar(0.15)), vel: randDir().multiplyScalar(0.8), c0: col(L.color, 1.8), life: rnd(0.3, 0.6), size0: 0.12, size1: 0.02, shape: RING }, true);
          } else {
            this.P({ pos: q, c0: col(L.color, 1.8), life: 0.22, size0: L.head * 0.8, size1: 0.05, shape: GLOW }, true);
          }
        }
        if (L.trail === 'needle') this.streaks.spawn(last, p, col(L.color, 1.4), 0.08, 0.12, BEAM);
      }
      this.projLast.set(pr.id, p);
    }
    for (const id of this.projLast.keys()) if (!seen.has(id)) this.projLast.delete(id);
    if (this.bomblets.size > 256) for (const id of this.bomblets) if (!seen.has(id)) this.bomblets.delete(id);
    this.updateBeams(dt);

    for (const r of world.robots) {
      if (r.alive) this.robotEmitters(r, dt);
      else this.wreckEmitter(r, dt);
    }

    // mines burying
    this.mineDust = this.mineDust.filter((m) => m.until > this.time);
    for (const [i, m] of this.mineDust.entries()) {
      for (let k = this.due(`mine${i}`, 10, dt); k > 0; k--) {
        this.P({ pos: m.pos.clone().add(V(rnd(-0.4, 0.4), 0.05, rnd(-0.4, 0.4))), vel: V(0, rnd(0.3, 1), 0), c0: DUST, c1: col('#8a7c6a'), alpha: 0.6, life: 0.6, size0: 0.15, size1: 0.35, shape: PUFF, drag: 2 });
      }
    }

    // bulkhead shimmer + turret glow
    for (const d of world.devices) {
      if (d.deviceId === 'bulkhead') {
        for (let k = this.due(`bh${d.id}`, 14, dt); k > 0; k--) {
          const side = V(Math.cos(d.yaw), 0, -Math.sin(d.yaw));
          const p = V(d.pos[0], d.pos[1], d.pos[2]).addScaledVector(side, rnd(-3, 3)).add(V(0, rnd(0.2, 2.8), 0));
          this.P({ pos: p, vel: V(0, 0.4, 0), c0: col('#7dffc0', 1.2), life: rnd(0.4, 0.8), size0: 0.3, size1: 0.05, shape: STAR }, true);
        }
      }
    }

    // follows (jump trails, speed streaks)
    this.follows = this.follows.filter((f) => f.until > this.time);
    for (const f of this.follows) {
      const r = world.getRobot(f.robotId);
      if (!r || !r.alive) continue;
      const p = V(r.pos[0], r.pos[1] + 0.4 + r.hoverHeight, r.pos[2]);
      if (f.kind === 'jump') {
        for (let k = this.due(`j${r.id}`, 30, dt); k > 0; k--) this.P({ pos: p.clone().add(randDir().multiplyScalar(0.4)), c0: col('#bff8ff', 1.6), life: 0.35, size0: 0.35, size1: 0.05, shape: GLOW }, true);
      } else if (Math.hypot(r.vel[0], r.vel[2]) > 2 && r.effects.speedBoost > 0) {
        for (let k = this.due(`s${r.id}`, 24, dt); k > 0; k--) {
          const v = V(-r.vel[0], 0, -r.vel[2]).multiplyScalar(0.6);
          this.P({ pos: p.clone().add(V(rnd(-0.6, 0.6), rnd(0, 1.6), rnd(-0.6, 0.6))), vel: v, c0: col('#ff7ad9', 1.8), life: 0.25, size0: 0.08, size1: 0.04, shape: SPARK }, true);
        }
      }
    }
  }

  /** A cone tick of robot r's weapon i (event or firing flag): keep its jet burning. */
  private holdCone(r: Robot, i: number, end: Vec3): void {
    const s = r.weaponStats(i);
    if (!s || s.family !== 'cone') return;
    // Until just past the next tick, so a held trigger draws one unbroken jet; a slow cone
    // (Spritz, one tick a second) stays a short burst per shot.
    const rate = s.rate > 0 ? s.rate : 5;
    const hold = Math.min(1 / rate, 0.2) + 0.08;
    const key = `cone${r.id}_${i}`;
    const jet = this.cones.get(key);
    if (jet) {
      jet.until = Math.max(jet.until, this.time + hold);
      jet.end = [...end] as Vec3;
    } else this.cones.set(key, { until: this.time + hold, end: [...end] as Vec3 });
  }

  private robotEmitters(r: Robot, dt: number): void {
    this.floorY = r.pos[1];
    try {
      this.robotEmittersInner(r, dt);
    } finally {
      this.floorY = -1e5;
    }
  }

  private robotEmittersInner(r: Robot, dt: number): void {
    const ctx = this.ctx!;
    const viewer = ctx.world.getRobot(ctx.localId);
    const hiddenFoe = r.effects.veil > 0 && viewer && viewer.team !== r.team;
    if (hiddenFoe) return;
    // cone weapons: a steady flame / spray jet while the weapon keeps ticking
    for (let i = 0; i < r.weapons.length; i++) {
      const w = r.weapons[i]!;
      const s = r.weaponStats(i);
      const key = `cone${r.id}_${i}`;
      if (!s || !w.mounted || s.family !== 'cone') {
        this.cones.delete(key);
        continue;
      }
      if (w.firing && w.beamEnd) this.holdCone(r, i, w.beamEnd);
      const jet = this.cones.get(key);
      if (!jet) continue;
      if (jet.until <= this.time) {
        this.cones.delete(key);
        continue;
      }
      const view = ctx.views?.get(r.id);
      const m = view?.muzzleWorld ? view.muzzleWorld(i, V()) : v3(muzzlePos(r, i));
      const to = v3(jet.end);
      const dir = to.clone().sub(m);
      const len = Math.max(1, dir.length());
      dir.normalize();
      const spread = (s.coneHalfAngleDeg * Math.PI) / 180;
      const flame = !s.barrel.energy && s.barrel.id !== 'spritz';
      const own = r.id === ctx.localId;
      for (let k = this.due(key, flame ? 60 : 40, dt); k > 0; k--) {
        // Launch speeds chosen so drag brings each particle to rest near the cone's end (its
        // range, or the wall in the way): the jet is as long as the weapon reaches.
        const d = coneDir(dir, spread * 0.8);
        if (flame) {
          const life = rnd(0.4, 0.55);
          this.P({ pos: m, vel: d.clone().multiplyScalar(launch(len * rnd(0.8, 1), 2.4, life)), c0: col('#ffe08a', 2.2), c1: col('#ff4a12', 1.5), alpha: own ? 0.7 : 0.95, life, size0: 0.25, size1: own ? rnd(1, 1.5) : rnd(1.3, 2), shape: PUFF, drag: 2.4, gravity: -3 });
          if (Math.random() < 0.3) this.P({ pos: m, vel: d.clone().multiplyScalar(launch(len * rnd(0.6, 0.9), 2, 0.9)), c0: SMOKE_GREY, c1: SMOKE_DARK, alpha: 0.45, life: 0.9, size0: 0.3, size1: 1.5, shape: PUFF, drag: 2, gravity: -2, delay: 0.25 });
          if (Math.random() < 0.25) this.P({ pos: m, vel: d.clone().multiplyScalar(launch(len * rnd(0.7, 1), 1.5, 0.5)), c0: col('#ffcf5a', 2.2), life: 0.5, size0: 0.06, size1: 0.03, shape: SPARK, drag: 1.5, gravity: -2 }, true);
        } else {
          const c = s.barrel.energy ? '#7ff0ff' : '#8affd8';
          const life = rnd(0.35, 0.5);
          this.P({ pos: m, vel: d.clone().multiplyScalar(launch(len * rnd(0.8, 1), 1.8, life)), c0: col(c, 1.8), c1: col('#3ab0a0'), life, size0: 0.1, size1: 0.05, shape: SPARK, drag: 1.8, gravity: 4 }, true);
          if (Math.random() < 0.4) this.P({ pos: m, vel: d.clone().multiplyScalar(launch(len * rnd(0.6, 0.9), 2.2, 0.6)), c0: col('#d8fff4'), c1: col('#9ad8c8'), alpha: 0.35, life: 0.6, size0: 0.2, size1: 1.1, shape: PUFF, drag: 2.2 });
        }
      }
      this.P({ pos: m, c0: col(flame ? '#ffb24a' : '#8affd8', 1.6), life: 0.05, size0: 0.6, size1: 0.8, shape: GLOW, alpha: 0.6 }, true);
    }

    // Stage 7 frames: motion anchors (dust / thrust / exhaust)
    const view = ctx.views?.get(r.id);
    const anchors = (view as MotionAnchorView | undefined)?.model?.motionAnchors?.();
    if (anchors && anchors.length) this.frameEmitters(r, anchors, dt);

    // damaged modules: A1's emitters when available, else sim module boxes
    const list = view?.damageEmitters?.();
    if (list && list.length) {
      for (const [j, em] of list.entries()) {
        em.obj.getWorldPosition(this.tmp);
        this.damageEmit(`${r.id}_${j}`, this.tmp, em.kind, em.intensity, dt);
      }
    } else {
      for (const slot of ['chassis', 'body', 'head', 'weapon0', 'weapon1', 'weapon2', 'weapon3'] as ModuleSlot[]) {
        const mod = r.modules[slot];
        if (!mod.present || (slot.startsWith('weapon') && mod.destroyed)) continue;
        const f = mod.destroyed ? 0 : mod.hp / Math.max(1, mod.max);
        if (f >= 0.5) continue;
        const b = ctx.world.moduleBox(r, slot);
        this.tmp.set(b.center[0], b.center[1] + b.half[1] * 0.6, b.center[2]);
        if (f < 0.25) this.damageEmit(`${r.id}${slot}s`, this.tmp, 'smoke', 1 - f * 4, dt);
        this.damageEmit(`${r.id}${slot}k`, this.tmp, 'spark', 1 - f * 2, dt);
      }
    }

    // terrain: water wakes / molten embers
    const zone = this.zoneAt(r.pos);
    const spd = Math.hypot(r.vel[0], r.vel[2]);
    if (zone && r.hoverHeight === 0 && spd > 1) {
      const p = V(r.pos[0], zone.y + 0.05, r.pos[2]);
      if (zone.kind === 'molten') {
        for (let k = this.due(`mol${r.id}`, 12, dt); k > 0; k--) this.P({ pos: p.clone().add(V(rnd(-0.6, 0.6), 0, rnd(-0.6, 0.6))), vel: V(rnd(-0.5, 0.5), rnd(2, 4), rnd(-0.5, 0.5)), c0: col('#ffb24a', 2.2), c1: col('#ff3a0a', 1.2), life: rnd(0.5, 0.9), size0: 0.07, size1: 0.03, shape: SPARK, drag: 1, gravity: 2 }, true);
      } else {
        const wc = zone.kind === 'coolant' ? '#9affe8' : zone.kind === 'slush' ? '#eef4f8' : '#d8f0ff';
        for (let k = this.due(`wk${r.id}`, 10 + spd * 3, dt); k > 0; k--) {
          const v = V(rnd(-1.5, 1.5) - r.vel[0] * 0.2, rnd(1.5, 3.5), rnd(-1.5, 1.5) - r.vel[2] * 0.2);
          this.P({ pos: p.clone().add(V(rnd(-0.5, 0.5), 0, rnd(-0.5, 0.5))), vel: v, c0: col(wc, 1.2), life: rnd(0.4, 0.7), size0: 0.12, size1: 0.06, shape: FLAKE, gravity: 12 });
        }
        if (this.due(`rp${r.id}`, 3, dt) > 0) this.rings.spawn([p.x, p.y, p.z], col(wc, 0.7), 0.8, 1.2, 0.5, 2.4, RIPPLE);
      }
    }

    // own-team veil shimmer
    if (r.effects.veil > 0) {
      for (let k = this.due(`veil${r.id}`, 10, dt); k > 0; k--) this.P({ pos: V(r.pos[0] + rnd(-0.8, 0.8), r.pos[1] + rnd(0.2, 2.4), r.pos[2] + rnd(-0.8, 0.8)), vel: V(0, 0.5, 0), c0: col('#c4b8ff', 1.4), life: 0.6, size0: 0.2, size1: 0.02, shape: STAR }, true);
    }
    // tar drips
    if (r.effects.slowTime > 0) {
      for (let k = this.due(`tar${r.id}`, 6, dt); k > 0; k--) this.P({ pos: V(r.pos[0] + rnd(-0.6, 0.6), r.pos[1] + rnd(0.5, 1.8), r.pos[2] + rnd(-0.6, 0.6)), vel: V(0, -0.5, 0), c0: col('#3a2a55'), c1: col('#1e1530'), life: 0.7, size0: 0.14, size1: 0.1, shape: PUFF, gravity: 8 });
    }
  }

  private damageEmit(key: string, p: THREE.Vector3, kind: 'smoke' | 'spark' | 'fire', intensity: number, dt: number): void {
    const I = Math.max(0, Math.min(1, intensity));
    if (kind === 'smoke') {
      for (let k = this.due(key, 4 + I * 8, dt); k > 0; k--) {
        this.P({ pos: p.clone().add(V(rnd(-0.15, 0.15), 0, rnd(-0.15, 0.15))), vel: V(rnd(-0.3, 0.3), rnd(1, 2), rnd(-0.3, 0.3)), c0: SMOKE_GREY, c1: SMOKE_DARK, alpha: 0.6 + I * 0.3, life: rnd(1, 1.8), size0: 0.2, size1: 0.6 + I * 0.6, shape: PUFF, drag: 1, gravity: -0.6 });
      }
    } else if (kind === 'fire') {
      for (let k = this.due(key, 10, dt); k > 0; k--) {
        this.P({ pos: p.clone().add(V(rnd(-0.2, 0.2), 0, rnd(-0.2, 0.2))), vel: V(0, rnd(1.5, 2.5), 0), c0: col('#ffe08a', 2.2), c1: col('#ff4a12', 1.2), life: rnd(0.35, 0.6), size0: 0.3, size1: 0.1, shape: PUFF, drag: 1.5, gravity: -1 });
      }
    } else {
      // intermittent spark spits
      if (this.due(key, 0.8 + I * 1.8, dt) > 0) {
        this.P({ pos: p, c0: col('#fff0b0', 2), life: 0.06, size0: 0.25, size1: 0.4, shape: STAR }, true);
        this.sparks(p, 5 + I * 5, 5, '#ffcf6a', V(0, 1, 0), 1.4, 0.05);
      }
    }
  }

  private wreckEmitter(r: Robot, dt: number): void {
    this.floorY = r.pos[1];
    try {
      this.wreckEmitterInner(r, dt);
    } finally {
      this.floorY = -1e5;
    }
  }

  private wreckEmitterInner(r: Robot, dt: number): void {
    const died = this.wrecks.get(r.id) ?? (this.wrecks.set(r.id, this.time - 10), this.time - 10);
    const age = this.time - died;
    const view = this.ctx?.views?.get(r.id);
    const list = view?.damageEmitters?.();
    if (list && list.length) {
      for (const [j, em] of list.entries()) {
        em.obj.getWorldPosition(this.tmp);
        this.damageEmit(`w${r.id}_${j}`, this.tmp, em.kind, em.kind === 'fire' ? Math.max(0, 1 - age / 12) : 1, dt);
      }
      return;
    }
    const p = V(r.pos[0], r.pos[1] + 1, r.pos[2]);
    const rate = age < 6 ? 10 : 4;
    for (let k = this.due(`wr${r.id}`, rate, dt); k > 0; k--) {
      this.P({ pos: p.clone().add(V(rnd(-0.4, 0.4), 0, rnd(-0.4, 0.4))), vel: V(rnd(-0.3, 0.3), rnd(1.2, 2.2), rnd(-0.3, 0.3)), c0: col('#4a4440'), c1: col('#24201e'), alpha: 0.55, life: rnd(2, 3), size0: 0.35, size1: 1.3, shape: PUFF, drag: 0.8, gravity: -0.5 });
    }
    if (age < 10) for (let k = this.due(`wf${r.id}`, 8 * (1 - age / 10), dt); k > 0; k--) this.P({ pos: p.clone().add(V(rnd(-0.4, 0.4), -0.4, rnd(-0.4, 0.4))), vel: V(0, 2, 0), c0: col('#ffe08a', 2.2), c1: col('#ff4a12', 1.2), life: 0.5, size0: 0.4, size1: 0.1, shape: PUFF, drag: 1.5 });
    if (this.due(`we${r.id}`, 1.5, dt) > 0) this.P({ pos: p, vel: V(rnd(-0.5, 0.5), rnd(2, 3), rnd(-0.5, 0.5)), c0: col('#ffb24a', 2), life: 1.2, size0: 0.06, size1: 0.03, shape: SPARK, drag: 0.5, gravity: -0.5 }, true);
  }

  private zoneAt(pos: Vec3): { y: number; kind: string } | null {
    const w = this.ctx?.world;
    if (!w) return null;
    if (!this.waterZones) {
      this.waterZones = [];
      for (const pr of w.map.primitives ?? []) {
        if (pr.solid !== false && !pr.hazard) continue;
        if (!/water|coolant|slush|molten/.test(pr.material)) continue;
        const a = ((pr.rotY ?? 0) * Math.PI) / 180;
        this.waterZones.push({ cx: pr.pos[0], cz: pr.pos[2], hx: pr.size[0] / 2, hz: pr.size[2] / 2, c: Math.cos(a), s: Math.sin(a), y: pr.pos[1] + pr.size[1] / 2, kind: pr.material.match(/water|coolant|slush|molten/)![0] });
      }
    }
    for (const z of this.waterZones) {
      const dx = pos[0] - z.cx;
      const dz = pos[2] - z.cz;
      const lx = dx * z.c - dz * z.s;
      const lz = dx * z.s + dz * z.c;
      if (Math.abs(lx) <= z.hx && Math.abs(lz) <= z.hz && Math.abs(pos[1] - z.y) < 1.5) return z;
    }
    return null;
  }

  // ------------------------------------------------------------------ update

  update(dt: number): void {
    if (this.paused) dt = 0;
    this.shake = Math.max(0, this.shake - dt * 2.8);
    let fdt = dt;
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      if (this.allowHitStop) fdt = dt * 0.08;
    }
    this.time += fdt;
    try {
      this.emitters(fdt);
    } catch (err) {
      if (import.meta.env?.DEV) console.debug('[vfx] emitter error', err);
    }
    for (const L of [this.normal, this.add]) {
      L.setTime(this.time);
      L.flush();
    }
    this.streaks.setTime(this.time);
    this.streaks.flush();
    this.scorch.setTime(this.time);
    this.scorch.flush();
    this.rings.setTime(this.time);
    this.rings.flush();
    this.updateChunks(fdt);
  }

  private updateChunks(dt: number): void {
    let n = 0;
    const keep: Chunk[] = [];
    for (const c of this.chunks) {
      c.life -= dt;
      if (c.life <= 0) continue;
      c.vel.y -= 20 * dt;
      c.pos.addScaledVector(c.vel, dt);
      if (c.pos.y < c.ground + c.size * 0.4) {
        c.pos.y = c.ground + c.size * 0.4;
        if (c.vel.y < -1.5 && c.bounced < 2) {
          c.vel.y *= -0.35;
          c.vel.x *= 0.5;
          c.vel.z *= 0.5;
          c.spin.multiplyScalar(0.5);
          c.bounced++;
        } else {
          c.vel.set(c.vel.x * 0.85, 0, c.vel.z * 0.85);
          c.spin.multiplyScalar(0.85);
        }
      }
      c.rot.x += c.spin.x * dt;
      c.rot.y += c.spin.y * dt;
      c.rot.z += c.spin.z * dt;
      if (c.smoke && c.bounced === 0 && Math.random() < dt * 25 * this.q) {
        this.P({ pos: c.pos.clone(), c0: SMOKE_GREY, c1: SMOKE_DARK, alpha: 0.6, life: 0.6, size0: 0.15, size1: 0.45, shape: PUFF, drag: 1 });
      }
      const s = c.size * Math.min(1, c.life / 0.6);
      this.qt.setFromEuler(c.rot);
      this.m4.compose(c.pos, this.qt, this.tmp2.set(s, s, s));
      this.chunkMesh.setMatrixAt(n, this.m4);
      this.chunkMesh.setColorAt(n, c.color);
      n++;
      keep.push(c);
    }
    this.chunks = keep;
    this.chunkMesh.count = n;
    this.chunkMesh.instanceMatrix.needsUpdate = true;
    if (this.chunkMesh.instanceColor) this.chunkMesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.normal.dispose();
    this.add.dispose();
    this.streaks.dispose();
    this.beamPool.dispose();
    this.scorch.dispose();
    this.rings.dispose();
    this.chunkMesh.geometry.dispose();
    (this.chunkMesh.material as THREE.Material).dispose();
    this.root.removeFromParent();
  }
}
