// The battle sun's shadows (shadow pass), applying the pure plan in shadowPlan.ts to three's lights.
// Three shadow maps, combined per pixel by the split-sun chunk (splitSunChunk.ts):
//  1. the sun's own map, fitted to the whole map: static casters only (STATIC_SHADOW_LAYER: the
//     world's merged shadow-only meshes from world/shadowProxy.ts, plus every layer-0 caster the
//     StaticShadowCache keeps), rendered when the map loads and again only when something static
//     changes (a prop broken or rebuilt, a mover found, late scenery joined);
//  2. a near map that follows the camera (a zero-intensity light, same direction): ~40 m box fitted
//     to the near part of the view and snapped to whole texels, ~2 cm per texel, rendered every
//     frame from layer 0 (small static and moving world casters, culled per object) and
//     NEAR_TILE_LAYER: the static world merged and cut into light-space cells (staticTiles.ts, only
//     the ≤ 3 × 3 cells under the box are drawn) and the robots in the box, each ONE merged mesh
//     (shadows/robotShadow.ts): the player's own robot from full detail, the others from low;
//  3. a far-robot map (a zero-intensity light), fitted to the whole map: robots outside the near
//     box (one merged low/far-detail mesh each, SHADOW_PROXY_LAYER) and moving world objects
//     outside it, re-rendered every few frames and on every hand-over, so no robot is ever in a
//     stale map. Big static layer-0 batches (props merged across the map) stop casting and get a
//     whole shadow-only twin in map 1 plus their share of the tiles in map 2.
// Robot views mark their root with tagRobotShadow(); the tag says whether it is the player's own
// robot and switches the model's shadow detail ('near' / 'near-low' = near map, 'proxy' = far map).

import * as THREE from 'three';
import { NEAR_SHADOW_LAYER, SHADOW_PROXY_LAYER } from '../parts/kit';
import { SHADOW_LAYER } from '../world/shadowProxy';
import type { ShadowDetail } from '../robotModel';
import type { QualityConfig } from '../world/qualityLevels';
import {
  FarShadowSchedule,
  fitNearBox,
  lightBasis,
  nearBoxOffset,
  nearShadowCamera,
  ROBOT_SHADOW_REACH,
  robotShadowRole,
  shadowPlanFor,
  StaticShadowCache,
  type LightBasis,
  type ShadowPlan,
  type ShadowRole,
  type Vec3,
} from './shadowPlan';
import { StaticTiles } from './staticTiles';
import { BlobShadows, type RobotFeet } from './blobShadows';
import { CAMERA_RIGS } from '../../../shared/cameraRig';

/**
 * Issue #76: the near box is fit to at most the default battle FOV. A wider player FOV only adds
 * the edges of the view, which the cached whole-map map and the far-robot map already cover;
 * fitting the box to them moved it onto more static tiles (+10–20 % shadow triangles at Drydock
 * and Wrenfield spawns for one degree more), past the shadow budgets.
 */
const NEAR_FIT_MAX_FOV = CAMERA_RIGS.new.fovDeg;

/**
 * Layer of the casters in the cached whole-map shadow: the world's shadow-only meshes live there
 * alone; layer-0 casters the cache keeps get it added (the main camera still draws them).
 */
export const STATIC_SHADOW_LAYER = SHADOW_LAYER;
/** Static casters cut into light-space tiles for the near map (drawn by its camera only): staticTiles.ts. */
export const NEAR_TILE_LAYER = NEAR_SHADOW_LAYER;
/** Static layer-0 casters wider than this (batches spanning the map) get a shadow-only twin, metres of bounding radius. */
const TWIN_RADIUS = 16;
/** Time a frame may spend cutting tiles for a new near box size in the background, ms. */
const CUT_BUDGET_MS = 4;
/** Moving casters smaller than this (bounding radius, m) never go to the far map. */
const SMALL_MOVER = 0.75;

export interface RobotShadowTag {
  /** The player's own robot: always casts into the near map, from full detail. */
  own: boolean;
  setShadowDetail(mode: ShadowDetail): void;
  /** Where the robot's feet are this frame (Shadows Off puts its blob there). */
  feet?(): RobotFeet;
}

/** Mark a battle robot's root for the sun shadows (its subtree is never a static caster). */
export function tagRobotShadow(root: THREE.Object3D, tag: RobotShadowTag): void {
  root.userData.robotShadow = tag;
}

interface RobotState {
  role: ShadowRole;
}

const LAYER_MASK = (l: number): number => 1 << l;

/**
 * Can a shadow-only twin stand in for this static caster: a big plain mesh or instanced batch (no
 * skinning, cut-outs) whose bounds span much of the map, so the near map could never cull it?
 */
function twinnable(m: THREE.Mesh): boolean {
  if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return false;
  if (m.customDepthMaterial || Array.isArray(m.material) || m.morphTargetInfluences) return false;
  const mat = m.material as THREE.MeshStandardMaterial;
  if (mat.transparent || mat.alphaTest > 0 || mat.alphaMap) return false;
  const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh) : null;
  if (inst) {
    if (!inst.boundingSphere) inst.computeBoundingSphere();
    return (inst.boundingSphere?.radius ?? 0) * m.getWorldScale(_s).x > TWIN_RADIUS;
  }
  if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
  return (m.geometry.boundingSphere?.radius ?? 0) * m.getWorldScale(_s).x > TWIN_RADIUS;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

/** World-space depth bias (metres) of each map as a fraction of a texel, and normal bias in texels. */
const DEPTH_BIAS_TEXELS = 0.6;
const NORMAL_BIAS_TEXELS = 1.4;

export class SunShadows {
  readonly near = new THREE.DirectionalLight(0xffffff, 0);
  readonly far = new THREE.DirectionalLight(0xffffff, 0);
  private plan: ShadowPlan;
  private basis: LightBasis | null = null;
  private mapBox: { min: Vec3; max: Vec3 } | null = null;
  private cache = new StaticShadowCache<THREE.Object3D>();
  private farSchedule: FarShadowSchedule<THREE.Object3D>;
  private readonly robots = new WeakMap<THREE.Object3D, RobotState>();
  private readonly farSet = new Set<THREE.Object3D>();
  private readonly robotList: THREE.Object3D[] = [];
  /** Moving world casters this frame (not in the cache): near map, or far map when outside the box. */
  private readonly dynamicList: THREE.Object3D[] = [];
  private readonly dynamicRoles = new WeakMap<THREE.Object3D, ShadowRole>();
  /** Bounding radius per caster (the cache keeps small late casters out of the whole-map shadow). */
  private readonly radii = new WeakMap<THREE.Object3D, number>();
  /** The static world for the near map, merged per light-space cell (NEAR_TILE_LAYER). */
  private tiles: StaticTiles | null = null;
  /** Tiles for a new box size being cut a few ms per frame (Shadows / Shadow distance changed mid-battle); replace `tiles` when whole. */
  private pendingTiles: StaticTiles | null = null;
  /** Whole shadow-only twins (STATIC_SHADOW_LAYER) of big static layer-0 casters, which stop casting themselves. */
  private readonly twins = new Map<THREE.Object3D, { mesh: THREE.Mesh; version: number; seen: boolean }>();
  private readonly twinRoot = new THREE.Group();
  private readonly twinMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
  /** Render all three maps on the next frame (map load, quality change). */
  private forceAll = true;
  /** Per-frame counters for checks (scripts, ?perf=1): what this frame re-rendered. */
  readonly last = { whole: false, near: false, far: false, nearRobots: 0, farRobots: 0, staticCasters: 0, dynamicCasters: 0 };

  /** Shadows Off (issue #73): a blob under each robot instead of any shadow map. */
  private readonly blobs = new BlobShadows();
  private readonly blobList: { key: THREE.Object3D; feet: RobotFeet }[] = [];

  constructor(
    private readonly sun: THREE.DirectionalLight,
    private readonly scene: THREE.Scene,
    q: QualityConfig,
    /** The GPU's largest texture side: no shadow map is made bigger (shadowPlanFor). */
    private readonly maxTextureSize = Infinity,
  ) {
    this.plan = shadowPlanFor(q, maxTextureSize);
    this.farSchedule = new FarShadowSchedule(this.plan.farRobots.every);
    this.near.name = 'sun-near-shadow';
    this.far.name = 'sun-far-robots-shadow';
    for (const l of [sun, this.near, this.far]) {
      l.castShadow = true;
      l.shadow.autoUpdate = false;
    }
    sun.shadow.camera.layers.set(STATIC_SHADOW_LAYER);
    this.near.shadow.camera.layers.set(0);
    this.near.shadow.camera.layers.enable(NEAR_TILE_LAYER);
    this.far.shadow.camera.layers.set(SHADOW_PROXY_LAYER);
    // the split-sun chunk expects the sun first, then near, then far among the shadowed directional lights
    scene.add(this.near, this.near.target, this.far, this.far.target);
    this.twinRoot.name = 'sun-shadow-twins';
    this.twinRoot.matrixAutoUpdate = false;
    scene.add(this.twinRoot);
    scene.add(this.blobs.mesh);
    this.configure(q);
  }

  /** Render all three maps on the next frame (checks: the cost of a full refresh). */
  invalidate(): void {
    this.forceAll = true;
  }

  /**
   * Map sizes and softness for a quality config (the sun's own map size and radius are set by
   * Renderer.applyShadowQuality). Shadows Off: the three lights keep casting (so no lit material
   * recompiles, which would hitch mid-battle) but no map is rendered or kept: their shadow
   * intensity is 0, which makes the split-sun chunk skip every lookup, and update() asks for no
   * shadow pass. Back on, every map is rendered on the next frame.
   */
  configure(q: QualityConfig): void {
    const oldExtent = this.plan.near.extent;
    this.plan = shadowPlanFor(q, this.maxTextureSize);
    this.farSchedule = new FarShadowSchedule(this.plan.farRobots.every);
    const free = (l: THREE.DirectionalLight): void => {
      l.shadow.map?.dispose();
      l.shadow.map = null;
    };
    const size = (l: THREE.DirectionalLight, s: number): void => {
      if (l.shadow.mapSize.x === s) return;
      l.shadow.mapSize.set(s, s);
      free(l);
    };
    size(this.near, this.plan.near.size);
    size(this.far, this.plan.farRobots.size);
    for (const l of [this.near, this.far]) {
      l.shadow.radius = this.plan.radius;
    }
    const on = this.plan.enabled;
    this.sun.shadow.intensity = on ? 1 : 0;
    this.near.shadow.intensity = on ? 1 : 0;
    if (!on) {
      this.far.shadow.intensity = 0;
      for (const l of [this.sun, this.near, this.far]) free(l);
    } else this.blobs.hide();
    if (this.mapBox) this.fitCameras();
    // the static tiles are cut to the box size: a new size is cut in the background (a whole cut
    // of a large map's static world takes ~150 ms, a hitch mid-battle) while the tiles of the old
    // size keep serving the new box (select() takes any box; a few more cells drawn meanwhile)
    if (this.plan.near.extent !== oldExtent) this.cutTilesInBackground();
    this.forceAll = true;
  }

  /** Tiles cut for the current light and near box size (half the box side: a box touches ≤ 3 × 3 cells). */
  private resetTiles(): void {
    if (!this.basis) return;
    this.pendingTiles?.dispose();
    this.pendingTiles = null;
    const cell = this.plan.near.extent / 2;
    if (!this.tiles) {
      this.tiles = new StaticTiles(NEAR_TILE_LAYER, this.basis, cell);
      this.scene.add(this.tiles.root);
    } else this.tiles.reset(this.basis, cell);
  }

  /** Start cutting tiles for the current box size alongside the ones in use (update() swaps them when done). */
  private cutTilesInBackground(): void {
    if (!this.basis || !this.tiles) return this.resetTiles();
    this.pendingTiles?.dispose();
    this.pendingTiles = null;
    const cell = this.plan.near.extent / 2;
    if (this.tiles.cellSize !== cell) this.pendingTiles = new StaticTiles(NEAR_TILE_LAYER, this.basis, cell);
  }

  /**
   * A new map: light direction (from), the box casters can be in. The sun's own camera has already
   * been fitted to the whole map (Renderer.fitSunShadow); the far-robot map copies it.
   */
  setMap(dirFrom: Vec3, mapBox: { min: Vec3; max: Vec3 }): void {
    this.basis = lightBasis(dirFrom);
    this.mapBox = mapBox;
    this.cache = new StaticShadowCache();
    this.resetTiles();
    this.fitCameras();
    this.forceAll = true;
  }

  private fitCameras(): void {
    const sc = this.sun.shadow.camera;
    const fc = this.far.shadow.camera;
    this.far.position.copy(this.sun.position);
    this.far.target.position.copy(this.sun.target.position);
    fc.left = sc.left;
    fc.right = sc.right;
    fc.bottom = sc.bottom;
    fc.top = sc.top;
    fc.near = sc.near;
    fc.far = sc.far;
    fc.updateProjectionMatrix();
    this.setBiases(this.far, (sc.right - sc.left) / this.far.shadow.mapSize.x, sc.far - sc.near);
    if (this.basis && this.mapBox) {
      const spec = nearShadowCamera({ cx: 0, cy: 0, half: this.plan.near.extent / 2 }, this.basis, this.mapBox);
      const nc = this.near.shadow.camera;
      nc.left = spec.left;
      nc.right = spec.right;
      nc.bottom = spec.bottom;
      nc.top = spec.top;
      nc.near = spec.near;
      nc.far = spec.far;
      nc.updateProjectionMatrix();
      this.setBiases(this.near, this.plan.near.texel, spec.far - spec.near);
    }
  }

  private setBiases(l: THREE.DirectionalLight, texel: number, depthRange: number): void {
    l.shadow.bias = -(DEPTH_BIAS_TEXELS * texel) / depthRange;
    l.shadow.normalBias = NORMAL_BIAS_TEXELS * texel;
  }

  /**
   * Once per battle frame, before rendering: sort casters into the maps, move the near box, and
   * say which maps render this frame. Returns true when any shadow map must be rendered.
   */
  update(camera: THREE.PerspectiveCamera): boolean {
    const basis = this.basis;
    const mapBox = this.mapBox;
    if (!basis || !mapBox) return false;
    if (!this.plan.enabled) {
      this.updateBlobs();
      return false;
    }
    // ---- casters: static cache for the world, robots collected (their subtrees are skipped)
    this.robotList.length = 0;
    this.dynamicList.length = 0;
    let statics = 0;
    const tiles = this.tiles!;
    tiles.begin();
    // tiles for a new box size, cut CUT_BUDGET_MS per frame alongside
    const pending = this.pendingTiles;
    const cutUntil = performance.now() + CUT_BUDGET_MS;
    pending?.begin();
    for (const t of this.twins.values()) t.seen = false;
    const visit = (o: THREE.Object3D, parentVisible: boolean): void => {
      if (o === tiles.root || o === this.twinRoot) return;
      const visible = parentVisible && o.visible;
      if (o.userData.robotShadow) {
        if (visible) this.robotList.push(o);
        return;
      }
      const m = o as THREE.Mesh;
      if ((m.isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints) && (o.castShadow || o.userData.sunTwin) && !o.userData.robotPart && !o.userData.shadowProxy) {
        const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh) : null;
        // version: instances rewritten, or vertices moved (a broken prop collapsed in its batch)
        const posVersion = (m.geometry?.getAttribute('position') as THREE.BufferAttribute | undefined)?.version ?? 0;
        const isStatic = this.cache.observe(o, { matrix: o.matrixWorld.elements, visible, version: posVersion + (inst ? inst.instanceMatrix.version * 1e6 + inst.count * 1e12 : 0), radius: this.radiusOf(m) });
        if (o.layers.mask === LAYER_MASK(STATIC_SHADOW_LAYER)) {
          // a world shadow-only mesh: whole-map map as is, near map through the tiles
          tiles.add(m, visible, posVersion);
          pending?.add(m, visible, posVersion, cutUntil);
        } else {
          if (isStatic !== o.layers.isEnabled(STATIC_SHADOW_LAYER)) {
            if (isStatic) o.layers.enable(STATIC_SHADOW_LAYER);
            else o.layers.disable(STATIC_SHADOW_LAYER);
          }
          // a big static batch (props merged across the map): never culled from the near map, so
          // it stops casting; a shadow-only twin casts for it in the whole-map map, the tiles in the near one
          const version = posVersion + (inst ? inst.instanceMatrix.version * 1e6 + inst.count * 1e12 : 0);
          if (isStatic && (o.userData.sunTwin || twinnable(m))) {
            o.castShadow = false;
            o.userData.sunTwin = true;
            tiles.add(m, visible, version);
            pending?.add(m, visible, version, cutUntil);
            this.syncTwin(m, visible, version, tiles);
          } else if (o.userData.sunTwin) {
            o.castShadow = true;
            delete o.userData.sunTwin;
          }
        }
        if (isStatic) {
          statics++;
          if (o.layers.isEnabled(SHADOW_PROXY_LAYER)) o.layers.disable(SHADOW_PROXY_LAYER);
        } else if (visible) this.dynamicList.push(o);
        else if (o.layers.isEnabled(SHADOW_PROXY_LAYER)) o.layers.disable(SHADOW_PROXY_LAYER);
      }
      const ch = o.children;
      for (let i = 0; i < ch.length; i++) visit(ch[i]!, visible);
    };
    visit(this.scene, true);
    tiles.end();
    if (pending) {
      pending.end();
      if (pending.complete) {
        // every static caster cut for the new box size: it takes over from the old tiles
        tiles.dispose();
        this.tiles = pending;
        this.pendingTiles = null;
        this.scene.add(pending.root);
      }
    }
    for (const [src, t] of this.twins)
      if (!t.seen) {
        t.mesh.removeFromParent();
        t.mesh.geometry.dispose();
        this.twins.delete(src);
      }
    const wholeDue = this.cache.endFrame();
    // WorldView enables layer 0 on the sun's camera for its own scheme; the cached map must see only static casters
    this.sun.shadow.camera.layers.mask = LAYER_MASK(STATIC_SHADOW_LAYER);

    // ---- near box from the camera; receivers between the followed robot's floor and ~14 m above it
    camera.updateMatrixWorld();
    camera.getWorldPosition(_v);
    const position: Vec3 = [_v.x, _v.y, _v.z];
    camera.getWorldQuaternion(_q);
    _v.set(0, 0, -1).applyQuaternion(_q);
    const forward: Vec3 = [_v.x, _v.y, _v.z];
    _v.set(0, 1, 0).applyQuaternion(_q);
    const up: Vec3 = [_v.x, _v.y, _v.z];
    let ground = position[1] - 5;
    for (const r of this.robotList)
      if ((r.userData.robotShadow as RobotShadowTag).own) {
        r.getWorldPosition(_v);
        ground = Math.min(_v.y, position[1] - 1);
      }
    ground -= 0.5;
    const fovY = Math.min(NEAR_FIT_MAX_FOV, (2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom) * 180) / Math.PI);
    const box = fitNearBox({ position, forward, up, fovY, aspect: camera.aspect, ground, ceiling: ground + 14 }, basis, this.plan.near);
    const spec = nearShadowCamera(box, basis, mapBox);
    this.tiles!.select(box.cx, box.cy, box.half);
    this.near.position.set(spec.position[0], spec.position[1], spec.position[2]);
    this.near.target.position.set(spec.target[0], spec.target[1], spec.target[2]);

    // ---- robots: near map (from what is drawn) or far-robot map (proxies), with hysteresis
    this.farSet.clear();
    // moving world casters: near map from layer 0; outside the box also the far map (layer 1)
    for (const o of this.dynamicList) {
      const m = o as THREE.Mesh;
      o.getWorldPosition(_v);
      let reach = 0;
      if (m.geometry) {
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
        reach = (m.geometry.boundingSphere?.radius ?? 0) * o.getWorldScale(_s).x;
      }
      const offset = nearBoxOffset(box, basis, [_v.x, _v.y, _v.z]) + Math.max(0, reach - ROBOT_SHADOW_REACH);
      // small movers (shots, mines, pick-up items) only shade the near map: far away their
      // shadows are a few texels, and their coming and going would keep re-rendering the far map
      const role = reach < SMALL_MOVER ? 'near' : robotShadowRole(this.dynamicRoles.get(o) ?? null, offset, this.plan.near);
      this.dynamicRoles.set(o, role);
      if ((role === 'far') !== o.layers.isEnabled(SHADOW_PROXY_LAYER)) {
        if (role === 'far') o.layers.enable(SHADOW_PROXY_LAYER);
        else o.layers.disable(SHADOW_PROXY_LAYER);
      }
      if (role === 'far') this.farSet.add(o);
    }
    let nearRobots = 0;
    for (const r of this.robotList) {
      const tag = r.userData.robotShadow as RobotShadowTag;
      r.getWorldPosition(_v);
      const prev = this.robots.get(r);
      const role = robotShadowRole(prev?.role ?? null, nearBoxOffset(box, basis, [_v.x, _v.y, _v.z]), this.plan.near, tag.own);
      if (!prev || prev.role !== role) {
        // near: the player's own robot from full detail, the others from low detail (half the triangles)
        tag.setShadowDetail(role === 'far' ? 'proxy' : tag.own ? 'near' : 'near-low');
        this.robots.set(r, { role });
      }
      if (role === 'far') this.farSet.add(r);
      else nearRobots++;
    }
    const farRobots = this.farSet.size - this.dynamicList.filter((o) => this.dynamicRoles.get(o) === 'far').length;
    const farDue = this.farSchedule.frame(this.farSet);
    // an empty far-robot map is not looked up at all (the chunk skips a zero-intensity shadow)
    this.far.shadow.intensity = this.farSet.size > 0 ? 1 : 0;

    const force = this.forceAll;
    this.forceAll = false;
    this.sun.shadow.needsUpdate = wholeDue || force;
    this.near.shadow.needsUpdate = true;
    this.far.shadow.needsUpdate = farDue || force;
    const l = this.last;
    l.whole = this.sun.shadow.needsUpdate;
    l.near = true;
    l.far = this.far.shadow.needsUpdate;
    l.nearRobots = nearRobots;
    l.farRobots = farRobots;
    l.staticCasters = statics;
    l.dynamicCasters = this.dynamicList.length;
    return true;
  }

  /** Shadows Off: a blob under every visible robot (one walk that stops at robot roots), no shadow map. */
  private updateBlobs(): void {
    this.blobList.length = 0;
    const visit = (o: THREE.Object3D): void => {
      if (!o.visible) return;
      const tag = o.userData.robotShadow as RobotShadowTag | undefined;
      if (tag) {
        const feet = tag.feet?.();
        if (feet) this.blobList.push({ key: o, feet });
        return;
      }
      const ch = o.children;
      for (let i = 0; i < ch.length; i++) visit(ch[i]!);
    };
    visit(this.scene);
    this.blobs.update(this.blobList);
    const l = this.last;
    l.whole = l.near = l.far = false;
    l.nearRobots = l.farRobots = l.staticCasters = l.dynamicCasters = 0;
  }

  /** Bounding radius of a caster in world metres (measured once per object; instanced: all instances). */
  private radiusOf(m: THREE.Mesh): number {
    let r = this.radii.get(m);
    if (r === undefined) {
      const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh) : null;
      if (inst && !inst.boundingSphere) inst.computeBoundingSphere();
      if (!inst && m.geometry && !m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const sphere = inst ? inst.boundingSphere : m.geometry?.boundingSphere;
      r = (sphere?.radius ?? Infinity) * m.getWorldScale(_s).x;
      this.radii.set(m, r);
    }
    return r;
  }

  /** The whole shadow-only twin of a big static caster, rebuilt when its vertices or instances change. */
  private syncTwin(src: THREE.Mesh, visible: boolean, version: number, tiles: StaticTiles): void {
    let t = this.twins.get(src);
    if (t && t.version !== version) {
      t.mesh.removeFromParent();
      t.mesh.geometry.dispose();
      t = undefined;
    }
    if (!t) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(tiles.positionsOf(src), 3));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, this.twinMaterial);
      mesh.name = `twin:${src.name || src.parent?.name || src.type}`;
      mesh.layers.set(STATIC_SHADOW_LAYER);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.twinRoot.add(mesh);
      mesh.updateMatrixWorld();
      t = { mesh, version, seen: true };
      this.twins.set(src, t);
    }
    t.seen = true;
    t.mesh.visible = visible;
  }
}
