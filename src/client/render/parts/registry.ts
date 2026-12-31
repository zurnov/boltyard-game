// Part mesh builder registry keyed by catalogue part id. Each builder returns a PartView
// whose root group has the named sockets listed in shared/robotLayout.ts SOCKETS:
//   frame: socket_body, socket_engine        shell: socket_head, socket_weapon0..3,
//   mechanism: socket_barrel                        socket_battery0..1, socket_device0..1
//   barrel: muzzle
// render/robotModel.ts assembles parts into modules and modules into a robot from a Loadout.
// Coordinates: front is +Z, the robot's LEFT is +X, Y up (see shared/robotLayout.ts).
// To add or replace a mesh: definePart('id', build, rig?) + registerPartBuilder in one of the
// parts/* files (see kit.ts).

import * as THREE from 'three';
import { Kit, M, instantiate, type PartColors } from './kit';

export interface PartAnimInput {
  time: number;
  dt: number;
  /** Signed forward speed of the chassis (m/s). */
  speed: number;
  /** Horizontal velocity in the chassis frame (x = left, z = forward). */
  localVel: [number, number];
  grounded: boolean;
  /** Weapon only: firing / spin state. */
  firing: boolean;
  spin: number;
  /** Chassis yaw rate (rad/s, + = turning toward +X/left). Optional. */
  turnRate?: number;
  /**
   * Robot level, optional: per weapon index, whether it is firing and its spin-up (0..1, e.g. a
   * `spinup` barrel's rate). robotModel hands each weapon's parts its own `firing` / `spin`.
   */
  weapons?: ({ firing: boolean; spin?: number } | null | undefined)[];
}

export interface PartView {
  root: THREE.Group;
  animate?(a: PartAnimInput): void;
  /**
   * Frames: an object whose position/rotation (chassis space, relative to socket_body) the
   * upper body follows — hover bob, walker sway, suspension. robotModel applies it.
   */
  carry?: THREE.Object3D;
  /** Weapon parts: called once per shot (recoil kick). */
  fire?(): void;
  /** The part's meshes (damage material swaps, highlighting). */
  meshes?: THREE.Mesh[];
  /** Detail levels, most detailed first (full, low, far); the robot model shows one at a time. */
  levels?: THREE.Mesh[];
  /** Low-detail shadow caster, hidden unless the robot's shadow detail is 'proxy' (see kit.ts). */
  shadowProxy?: THREE.Mesh;
  /**
   * Effect anchor points (exhausts, thrusters, dust) — world positions via getWorldPosition.
   * userData.fx = 'dust' | 'thrust' | 'exhaust'; userData.intensity (0..1) is kept up to date
   * by the part's animation (throttle / ground speed).
   */
  anchors?: THREE.Object3D[];
  /** Triangle count of the part geometry (full detail / low / far level). */
  tris?: number;
  lowTris?: number;
  farTris?: number;
}

export type PartBuilder = (colors: PartColors) => PartView;

const builders = new Map<string, PartBuilder>();

export function registerPartBuilder(id: string, b: PartBuilder): void {
  builders.set(id, b);
}

export function hasPartBuilder(id: string): boolean {
  return builders.has(id);
}

let missing: ReturnType<Kit['build']> | null = null;

/** Build a part; unknown ids get a magenta placeholder so missing art is obvious. */
export function buildPart(id: string, colors: PartColors): PartView {
  const b = builders.get(id);
  if (b) return b(colors);
  if (!missing) missing = new Kit().rbox({ color: 0xff00ff }, [0.8, 0.8, 0.8], [0, 0.4, 0]).build();
  const inst = instantiate(missing, colors);
  void M;
  return { root: inst.root, meshes: inst.meshes };
}
