// Thin wrapper over Rapier: map colliders, robot capsules + per-module hitboxes, ray casts.
// Team shields (bulkhead, §2.6) use a per-team collision group so allies' shots and
// capsules pass through while enemies are blocked.
// No rigid bodies are simulated; every collider is parentless and positioned by the sim.
// world.step() is called once per tick only to refresh the broad phase for queries.

import RAPIER from '@dimforge/rapier3d-compat';
import { CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS, CONTROLLER_OFFSET, SNAP_TO_GROUND } from '../shared/constants';
import { deg2rad, normalize } from '../shared/math';
import { solidPoints } from '../shared/maps/solids';
import { bakeTerrain, terrainTriangles, terrainVertices, type BakedTerrain } from '../shared/maps/terrain';
import type { MapDef, MapPrimitive } from '../shared/maps/types';
import type { ModuleSlot, RobotId, Team, Vec3 } from '../shared/types';
import { MODULE_SLOTS } from '../shared/types';

let initPromise: Promise<void> | null = null;

/** Rapier's WASM must be initialised once before any World is created. */
export function initPhysics(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

// Collision groups: (memberships << 16) | filter
export const G_MAP = 0x0001;
export const G_CAPSULE = 0x0002;
export const G_PART = 0x0004;
export const G_DEVICE_SOLID = 0x0008;
export const G_DEVICE_SENSOR = 0x0010;
export const G_SHIELD_RED = 0x0020;
export const G_SHIELD_BLUE = 0x0040;
export const G_QUERY = 0x0100;
export const groups = (member: number, filter: number): number => ((member & 0xffff) << 16) | (filter & 0xffff);
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

export type ColliderTag =
  /**
   * Static map geometry: primitive `primIndex` of MapDef.primitives, or (issue #89) the terrain
   * collider (a trimesh), `terrain: true` with primIndex -1.
   */
  | { kind: 'map'; primIndex: number; hazard: boolean; navIgnore: boolean; terrain?: true }
  | { kind: 'capsule'; robotId: RobotId }
  | { kind: 'part'; robotId: RobotId; slot: ModuleSlot }
  | { kind: 'device'; entityId: number }
  /** Destructible map prop (Stage 3, src/sim/props.ts). Collision group G_MAP. */
  | { kind: 'prop'; index: number }
  /** Elevator platform column (Stage 3, src/sim/traversal.ts). Collision group G_MAP. */
  | { kind: 'elevator'; index: number };

export interface RayHit {
  distance: number;
  point: Vec3;
  normal: Vec3;
  tag: ColliderTag;
  collider: RAPIER.Collider;
}

export interface RobotColliders {
  capsule: RAPIER.Collider;
  parts: Record<ModuleSlot, RAPIER.Collider>;
  controller: RAPIER.KinematicCharacterController;
  /** Query groups for this robot's movement (map, capsules, solid devices, enemy shields). */
  moveGroups: number;
}

/** Shield group of a team's own bulkheads. */
export function shieldGroup(team: Team): number {
  return team === 'red' ? G_SHIELD_RED : G_SHIELD_BLUE;
}
/** Shield group that blocks `team` (the enemy's shields). */
export function enemyShieldGroup(team: Team): number {
  return team === 'red' ? G_SHIELD_BLUE : G_SHIELD_RED;
}

/** What a ray should be able to hit (team-neutral; prefer shotMask(team) for shots). */
export const MASK_SHOTS = G_MAP | G_PART | G_DEVICE_SOLID | G_DEVICE_SENSOR | G_SHIELD_RED | G_SHIELD_BLUE;
export const MASK_WORLD = G_MAP | G_DEVICE_SOLID;
export const MASK_MAP_ONLY = G_MAP;
/** Shots by `team`: everything except that team's own shields. */
export function shotMask(team: Team): number {
  return G_MAP | G_PART | G_DEVICE_SOLID | G_DEVICE_SENSOR | enemyShieldGroup(team);
}
/** Line-of-sight blockers for `team` (map, solid devices, enemy shields). */
export function worldMask(team: Team): number {
  return G_MAP | G_DEVICE_SOLID | enemyShieldGroup(team);
}

export function yawQuat(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

export class Physics {
  readonly world: RAPIER.World;
  private readonly tags = new Map<number, ColliderTag>();

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  }

  tagOf(c: RAPIER.Collider): ColliderTag | undefined {
    return this.tags.get(c.handle);
  }

  private create(desc: RAPIER.ColliderDesc, tag: ColliderTag): RAPIER.Collider {
    const c = this.world.createCollider(desc);
    this.tags.set(c.handle, tag);
    return c;
  }

  remove(c: RAPIER.Collider): void {
    this.tags.delete(c.handle);
    this.world.removeCollider(c, false);
  }

  addMap(map: MapDef): void {
    map.primitives.forEach((p, i) => {
      if (p.solid === false) return;
      const desc = primitiveCollider(p);
      if (!desc) return;
      desc.setCollisionGroups(groups(G_MAP, 0xffff));
      this.create(desc, { kind: 'map', primIndex: i, hazard: !!p.hazard, navIgnore: !!p.navIgnore });
    });
    if (map.terrain) {
      // Shots, sight lines and every other query hit it; robots' capsules (the character
      // controller) do not: the sim stands robots on terrain itself (sim/terrainContact.ts, #156).
      const desc = terrainCollider(bakeTerrain(map.terrain)).setCollisionGroups(groups(G_MAP, 0xffff & ~G_CAPSULE));
      this.create(desc, { kind: 'map', primIndex: -1, hazard: false, navIgnore: false, terrain: true });
    }
  }

  createRobot(robotId: RobotId, team: Team, partHalfExtents: Record<ModuleSlot, Vec3>, maxSlopeDeg: number): RobotColliders {
    const moveGroups = groups(G_CAPSULE, G_MAP | G_CAPSULE | G_DEVICE_SOLID | enemyShieldGroup(team));
    const capDesc = RAPIER.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS).setCollisionGroups(moveGroups);
    const capsule = this.create(capDesc, { kind: 'capsule', robotId });
    const parts = {} as Record<ModuleSlot, RAPIER.Collider>;
    for (const slot of MODULE_SLOTS) {
      const h = partHalfExtents[slot];
      const d = RAPIER.ColliderDesc.cuboid(h[0], h[1], h[2])
        .setSensor(true)
        .setCollisionGroups(groups(G_PART, G_QUERY));
      parts[slot] = this.create(d, { kind: 'part', robotId, slot });
    }
    const controller = this.world.createCharacterController(CONTROLLER_OFFSET);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.setMaxSlopeClimbAngle(deg2rad(maxSlopeDeg));
    controller.setMinSlopeSlideAngle(deg2rad(maxSlopeDeg + 5));
    controller.enableAutostep(0.45, 0.3, false);
    controller.enableSnapToGround(SNAP_TO_GROUND);
    controller.setSlideEnabled(true);
    controller.setApplyImpulsesToDynamicBodies(false);
    return { capsule, parts, controller, moveGroups };
  }

  removeRobot(rc: RobotColliders): void {
    this.remove(rc.capsule);
    for (const slot of MODULE_SLOTS) this.remove(rc.parts[slot]);
    this.world.removeCharacterController(rc.controller);
  }

  /**
   * Device collider. 'solid' blocks everything; 'sensor' is only hit by shots/queries;
   * a Team value makes a team shield (blocks that team's enemies, not its allies).
   */
  createDeviceBox(entityId: number, center: Vec3, half: Vec3, yaw: number, kind: 'solid' | 'sensor' | Team): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
      .setTranslation(center[0], center[1], center[2])
      .setRotation(yawQuat(yaw));
    if (kind === 'solid') d.setCollisionGroups(groups(G_DEVICE_SOLID, 0xffff));
    else if (kind === 'sensor') d.setSensor(true).setCollisionGroups(groups(G_DEVICE_SENSOR, G_QUERY));
    else d.setCollisionGroups(groups(shieldGroup(kind), 0xffff));
    return this.create(d, { kind: 'device', entityId });
  }

  /**
   * Solid body of a deployable for MOVEMENT only (e.g. a turret): robots' capsules collide
   * with it, but shots, line of sight and other queries ignore it (they use the device's
   * sensor box, so the device still takes hits as one module).
   */
  createMoveBlocker(entityId: number, center: Vec3, half: Vec3, yaw: number): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
      .setTranslation(center[0], center[1], center[2])
      .setRotation(yawQuat(yaw))
      .setCollisionGroups(groups(G_DEVICE_SOLID, G_CAPSULE));
    return this.create(d, { kind: 'device', entityId });
  }

  /**
   * A static-group (G_MAP) box that the sim may move or remove later: destructible props and
   * elevator columns. Blocks movement, shots and line of sight like map geometry.
   */
  createMapBox(center: Vec3, half: Vec3, yaw: number, tag: ColliderTag): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
      .setTranslation(center[0], center[1], center[2])
      .setRotation(yawQuat(yaw))
      .setCollisionGroups(groups(G_MAP, 0xffff));
    return this.create(d, tag);
  }

  /**
   * Move a capsule with the character controller. Returns the applied translation and
   * whether the capsule ended grounded.
   */
  moveCapsule(rc: RobotColliders, desired: Vec3): { moved: Vec3; grounded: boolean } {
    rc.controller.computeColliderMovement(
      rc.capsule,
      { x: desired[0], y: desired[1], z: desired[2] },
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      rc.moveGroups,
    );
    const m = rc.controller.computedMovement();
    return { moved: [m.x, m.y, m.z], grounded: rc.controller.computedGrounded() };
  }

  /** Refresh the broad phase after colliders were moved. */
  step(): void {
    this.world.step();
  }

  /**
   * Cast a ray. `mask` is a combination of G_* groups. `ignore` filters colliders by tag
   * (return true to skip).
   */
  raycast(origin: Vec3, dir: Vec3, maxDist: number, mask: number, ignore?: (tag: ColliderTag) => boolean): RayHit | null {
    const d = normalize(dir);
    const ray = new RAPIER.Ray({ x: origin[0], y: origin[1], z: origin[2] }, { x: d[0], y: d[1], z: d[2] });
    // Disabled colliders (broken props, lost weapons) are skipped even before the next
    // broad-phase refresh.
    const predicate = (c: RAPIER.Collider): boolean => {
      if (!c.isEnabled()) return false;
      const t = this.tags.get(c.handle);
      return t !== undefined && (!ignore || !ignore(t));
    };
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDist,
      true,
      undefined,
      groups(G_QUERY, mask),
      undefined,
      undefined,
      predicate,
    );
    if (!hit) return null;
    const tag = this.tags.get(hit.collider.handle);
    if (!tag) return null;
    const t = hit.timeOfImpact;
    return {
      distance: t,
      point: [origin[0] + d[0] * t, origin[1] + d[1] * t, origin[2] + d[2] * t],
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      tag,
      collider: hit.collider,
    };
  }

  /**
   * Distance from `point` (on or inside collider `c`) along `dir` to where the ray leaves
   * `c`, or null. Used by penetrating shots to find the far side of an obstacle.
   */
  exitDistance(c: RAPIER.Collider, point: Vec3, dir: Vec3, maxDist: number): number | null {
    const d = normalize(dir);
    const start = { x: point[0] + d[0] * 0.01, y: point[1] + d[1] * 0.01, z: point[2] + d[2] * 0.01 };
    const toi = c.castRay(new RAPIER.Ray(start, { x: d[0], y: d[1], z: d[2] }), maxDist, false);
    return toi >= 0 ? toi + 0.01 : null;
  }

  /**
   * True when a collider in `mask` (not skipped by `ignore`) lies within `radius` of `p`: one ball
   * overlap query (the battle camera's near-plane check, in place of six axis rays).
   */
  nearSolid(p: Vec3, radius: number, mask: number, ignore?: (tag: ColliderTag) => boolean): boolean {
    let ball = this.balls.get(radius);
    if (!ball) this.balls.set(radius, (ball = new RAPIER.Ball(radius)));
    const predicate = (c: RAPIER.Collider): boolean => {
      if (!c.isEnabled()) return false;
      const t = this.tags.get(c.handle);
      return t !== undefined && (!ignore || !ignore(t));
    };
    return this.world.intersectionWithShape({ x: p[0], y: p[1], z: p[2] }, IDENTITY, ball, undefined, groups(G_QUERY, mask), undefined, undefined, predicate) !== null;
  }
  private readonly balls = new Map<number, RAPIER.Ball>();

  /** True when nothing in `mask` blocks the segment a -> b. */
  lineOfSight(a: Vec3, b: Vec3, mask = MASK_WORLD): boolean {
    const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len < 1e-4) return true;
    return this.raycast(a, d, len, mask) === null;
  }

  free(): void {
    this.world.free();
  }
}

function primitiveCollider(p: MapPrimitive): RAPIER.ColliderDesc | null {
  const rot = yawQuat(deg2rad(p.rotY ?? 0));
  let desc: RAPIER.ColliderDesc | null;
  if (p.kind === 'box') {
    desc = RAPIER.ColliderDesc.cuboid(p.size[0] / 2, p.size[1] / 2, p.size[2] / 2);
  } else if (p.kind === 'cylinder') {
    desc = RAPIER.ColliderDesc.cylinder(p.size[1] / 2, p.size[0] / 2);
  } else {
    // ramps, prisms and convex pieces (issue #93): the convex hull of the piece's points
    desc = RAPIER.ColliderDesc.convexHull(new Float32Array(solidPoints(p).flat()));
  }
  if (!desc) return null;
  return desc.setTranslation(p.pos[0], p.pos[1], p.pos[2]).setRotation(rot);
}

/**
 * The terrain as one Rapier trimesh on the sampler's triangles (shared/maps/terrain.ts
 * terrainTriangles); FIX_INTERNAL_EDGES keeps robots from catching on the seams between triangles.
 *
 * Why a trimesh and not ColliderDesc.heightfield (issue #89, measured on Rapier 0.21): the
 * character controller's ground casts cost about 1.4x more against a heightfield of the same
 * cells (a 5v5 bot tick on Terrain Lab 0.79 ms against 0.60 ms; a cuboid floor 0.27 ms), and
 * the heightfield's ray cast misses rays lying exactly in the vertical plane of one of its grid
 * lines (its cell walk never steps when a direction component is 0): straight down at a whole z
 * on a whole-metre grid, or a shot aimed exactly along x. The trimesh's BVH has neither problem.
 * Splitting the ground into several colliders made ticks slower.
 */
function terrainCollider(t: BakedTerrain): RAPIER.ColliderDesc {
  return RAPIER.ColliderDesc.trimesh(terrainVertices(t), terrainTriangles(t), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
}
