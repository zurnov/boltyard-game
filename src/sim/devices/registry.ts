// Device registry (§2.6). A handler activates from a robot (Q/E) and may spawn
// DeviceEntity objects that tick each step. Energy cost, cooldown and the "can act" check
// are handled by devices/index.ts; `activate` only decides whether the device can be used
// here (placement) and does its effect.
// To add a device: add its DeviceDef to shared/catalog/devices.ts, write a handler file here,
// add one registerDevice line in devices/index.ts.

import { DEPLOY_MIN_SPACING } from '../../shared/constants';
import type { DeviceDef } from '../../shared/catalog';
import { dist2D, yawForward } from '../../shared/math';
import { G_MAP } from '../physics';
import { insideProp } from '../props';
import { onTraversal } from '../traversal';
import type { Json, RobotId, Team, Vec3 } from '../../shared/types';
import type { Robot } from '../Robot';
import type { World } from '../World';

/** A live device in the world (mine, wall, turret). Plain JSON-safe data. */
export interface DeviceEntity {
  id: number;
  deviceId: string;
  ownerId: RobotId;
  team: Team;
  pos: Vec3;
  yaw: number;
  hp: number;
  maxHp: number;
  age: number;
  /** Seconds to live, or null for no limit (mines last the round). */
  ttl: number | null;
  /** Kind-specific state (armed / buried flags, fire cooldown, target...). */
  data: { [key: string]: Json };
}

export interface DeviceHandler {
  id: string;
  /** Use the device. Return false if it cannot be used here (no energy or cooldown is spent). */
  activate(world: World, robot: Robot, def: DeviceDef): boolean;
  /** Per-tick update for entities this handler spawned. */
  tick?(world: World, entity: DeviceEntity, dt: number): void;
}

const handlers = new Map<string, DeviceHandler>();

export function registerDevice(h: DeviceHandler): void {
  handlers.set(h.id, h);
}

export function getDeviceHandler(id: string): DeviceHandler | undefined {
  return handlers.get(id);
}

export function registeredDevices(): string[] {
  return [...handlers.keys()];
}

/**
 * Placement rules (§2.6): two deployables cannot share a spot (DEPLOY_MIN_SPACING), and
 * nothing may be deployed on a jump pad, an elevator, inside a prop, or where the mode forbids it.
 */
export function canDeployAt(world: World, pos: Vec3): boolean {
  if (world.devices.some((d) => dist2D(d.pos, pos) < DEPLOY_MIN_SPACING && Math.abs(d.pos[1] - pos[1]) < 2)) return false;
  if (onTraversal(world, pos)) return false;
  if (insideProp(world, pos, 0.2)) return false;
  if (world.mode.blocksDeploy?.(world, pos)) return false;
  return true;
}

/** Floor point under (x, z), searching down from `fromY` + 1.5 m (map, props, elevators). */
export function groundAt(world: World, x: number, z: number, fromY: number, depth = 6): Vec3 | null {
  const top = fromY + 1.5;
  const hit = world.physics.raycast([x, top, z], [0, -1, 0], depth + 1.5, G_MAP);
  return hit ? [x, hit.point[1], z] : null;
}

/**
 * Ground point `distance` m ahead of the robot's upper body, or null when a wall is in the
 * way (no deploying through walls) or there is no floor within 3 m below / 1.5 m above.
 */
export function deployPointAhead(world: World, robot: Robot, distance: number): Vec3 | null {
  const f = yawForward(robot.upperYaw);
  const chest: Vec3 = [robot.pos[0], robot.pos[1] + 1.2, robot.pos[2]];
  const hit = world.physics.raycast(chest, f, distance + 0.5, G_MAP);
  if (hit) return null;
  const g = groundAt(world, robot.pos[0] + f[0] * distance, robot.pos[2] + f[2] * distance, robot.pos[1], 4.5);
  if (!g || g[1] < robot.pos[1] - 3) return null;
  return g;
}

/** Create and register a device entity (caller adds an optional collider). */
export function makeEntity(world: World, robot: Robot, deviceId: string, pos: Vec3, hp: number, ttl: number | null, data: DeviceEntity['data'] = {}): DeviceEntity {
  return { id: world.newEntityId(), deviceId, ownerId: robot.id, team: robot.team, pos, yaw: robot.upperYaw, hp, maxHp: hp, age: 0, ttl, data };
}
