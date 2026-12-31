// Where each module sits on a robot. The sim builds hitboxes from this and the client
// part builders place sockets to match. Offsets are in metres, relative to the robot's
// ground point (+hover height), in the rotated frame where local +Z is forward and
// local +X is the robot's LEFT (see shared/math.ts yaw conventions).
//
// `frame` says which yaw rotates the box: the chassis follows chassisYaw, the upper
// body (body, head, weapons) follows upperYaw.
//
// Weapon slots (§2.1): 0 left upper, 1 right upper, 2 left lower, 3 right lower. The
// positions are fixed per slot; a 2-arm shell uses slots 0 and 1 only.

import { CAMERA_RIGS } from './cameraRig';
import type { ModuleSlot, Vec3 } from './types';

export interface ModuleBox {
  slot: ModuleSlot;
  frame: 'chassis' | 'upper';
  /** Centre offset. */
  offset: Vec3;
  /** Half extents. */
  half: Vec3;
}

/** Upper body pivot height above the ground point (top of the chassis). */
export const BODY_PIVOT_Y = 1.05;
const ARM_X = 1.15;
const ARM_Y_UPPER = 0.9; // relative to the body pivot
const ARM_Y_LOWER = 0.3;
/** Weapon module length forward of its socket (mechanism + barrel). */
const WEAPON_LEN = 1.6;

/** Weapon socket offsets relative to socket_body (the body pivot), by weapon index. */
export const WEAPON_SOCKETS: readonly Vec3[] = [
  [ARM_X, ARM_Y_UPPER, 0],
  [-ARM_X, ARM_Y_UPPER, 0],
  [ARM_X, ARM_Y_LOWER, 0],
  [-ARM_X, ARM_Y_LOWER, 0],
];

const weaponBox = (i: number): ModuleBox => {
  const s = WEAPON_SOCKETS[i]!;
  return {
    slot: `weapon${i}` as ModuleSlot,
    frame: 'upper',
    offset: [s[0], BODY_PIVOT_Y + s[1], WEAPON_LEN / 2 - 0.4],
    half: [0.26, 0.26, WEAPON_LEN / 2],
  };
};

export const MODULE_BOXES: Readonly<Record<ModuleSlot, ModuleBox>> = {
  chassis: { slot: 'chassis', frame: 'chassis', offset: [0, 0.55, 0], half: [1.0, 0.5, 1.25] },
  body: { slot: 'body', frame: 'upper', offset: [0, 1.65, 0], half: [0.8, 0.6, 0.7] },
  head: { slot: 'head', frame: 'upper', offset: [0, 2.55, 0.1], half: [0.42, 0.32, 0.42] },
  weapon0: weaponBox(0),
  weapon1: weaponBox(1),
  weapon2: weaponBox(2),
  weapon3: weaponBox(3),
};

/**
 * Stage 5: chassis and body hitboxes scale with the class of the frame / shell (a Tin can is
 * a smaller target than a Vault, as the meshes show). Positions stay fixed per slot.
 * Stage 7 single crosshair: L 0.85 → 0.9, H 1.2 → 1.12 — converged guns stopped missing small
 * robots by the side-mount offset, which had swung class win rates to light 56% / heavy 42%.
 */
export const CLASS_HITBOX_SCALE: Readonly<Record<'L' | 'M' | 'H', number>> = { L: 0.9, M: 1, H: 1.12 };

/** Half extents of a module's hitbox for a robot with these frame / shell classes. */
export function moduleHalf(slot: ModuleSlot, frameCls: 'L' | 'M' | 'H', shellCls: 'L' | 'M' | 'H'): Vec3 {
  const h = MODULE_BOXES[slot].half;
  const k = slot === 'chassis' ? CLASS_HITBOX_SCALE[frameCls] : slot === 'body' ? CLASS_HITBOX_SCALE[shellCls] : 1;
  return [h[0] * k, h[1] * k, h[2] * k];
}

/**
 * Socket positions used by client part builders (same numbers as MODULE_BOXES).
 * Named Object3Ds the builders must add:
 *   frame:     socket_body (upper-body pivot), socket_engine
 *   shell:     socket_head, socket_weapon0..3 (only as many as arms), socket_battery0..1,
 *              socket_device0..1
 *   mechanism: socket_barrel
 *   barrel:    muzzle
 */
export const SOCKETS = {
  /** On the frame: where the upper body pivots. */
  body: [0, BODY_PIVOT_Y, 0] as Vec3,
  /** On the frame: engine block (rear of the chassis). */
  engine: [0, 0.75, -0.75] as Vec3,
  /** On the shell (relative to socket_body). */
  head: [0, 1.2, 0.1] as Vec3,
  weapons: WEAPON_SOCKETS,
  /** Batteries sit on the shell's back. */
  batteries: [
    [0.35, 0.6, -0.75],
    [-0.35, 0.6, -0.75],
  ] as Vec3[],
  /** Device pods on the shell's shoulders/top. */
  devices: [
    [0.5, 1.15, -0.35],
    [-0.5, 1.15, -0.35],
  ] as Vec3[],
  /** On a mechanism: where the barrel attaches (local forward). */
  barrel: [0, 0, 0.45] as Vec3,
  /** Muzzle offset from the barrel origin, local forward. */
  muzzle: [0, 0, 0.85] as Vec3,
};

/** Muzzle offset in the upper frame (from the ground point) for a weapon index. */
export function muzzleOffset(i: number): Vec3 {
  const s = WEAPON_SOCKETS[i]!;
  return [s[0], BODY_PIVOT_Y + s[1], SOCKETS.barrel[2] + SOCKETS.muzzle[2]];
}

/**
 * Stage 7 Twin mechanism: the barrel is mounted twice, side by side, each `TWIN_BARREL_GAP`/2
 * to the side of the single-barrel socket (local X; +X is the robot's left). Art builds the
 * two barrels at `SOCKETS.barrel ± TWIN_BARREL_OFFSETS[k]`; the sim fires from
 * `twinMuzzleOffset(i, k)` (k = 0 left barrel, 1 right barrel), alternating per trigger cycle
 * starting with k = 0.
 */
export const TWIN_BARREL_GAP = 0.34;
export const TWIN_BARREL_OFFSETS: readonly Vec3[] = [
  [TWIN_BARREL_GAP / 2, 0, 0],
  [-TWIN_BARREL_GAP / 2, 0, 0],
];

/** Muzzle offset (upper frame, from the ground point) of barrel k of a Twin weapon in slot i. */
export function twinMuzzleOffset(i: number, k: number): Vec3 {
  const m = muzzleOffset(i);
  const o = TWIN_BARREL_OFFSETS[k === 1 ? 1 : 0]!;
  return [m[0] + o[0], m[1] + o[1], m[2] + o[2]];
}

// ---- Aim origin P0 (Stage 7 aim model, §2.4) ------------------------------------------
// The crosshair ray and every shot's aimed point start at P0, a point fixed to the robot:
// laterally centred, AIM_ORIGIN_HEIGHT above its hover-lifted ground point (sim/weapons/common.ts
// lowers it only under a low ceiling, the same way on client and server). The client camera
// sits on the line through P0 along the aim, CAMERA_BOOM behind it, so the screen centre IS
// the sim's aim line whatever the boom length.

/**
 * Highest point of a build above its hover-lifted ground point, by head. Measured from the
 * meshes over every frame × shell × device × weapon: the top depends only on the head (the
 * head socket height is the same on every shell).
 */
export const HEAD_VISUAL_TOP: Readonly<Record<string, number>> = {
  bucket: 3.03,
  visor: 3.1,
  lantern: 3.1,
  periscope: 3.18,
  kettle: 3.01,
  goggles: 2.93,
  beacon: 2.93,
};
/** The tallest build's top (Periscope); also the fallback for an unknown head. */
export const ROBOT_VISUAL_TOP = 3.18;
/** Visual top of a build with this head. */
export function robotVisualTop(head: string | undefined): number {
  return (head && HEAD_VISUAL_TOP[head]) || ROBOT_VISUAL_TOP;
}
/** Camera boom length (P0 → camera) in the open: the default rig's (shared/cameraRig.ts). */
export const CAMERA_BOOM = CAMERA_RIGS.new.boom;
/**
 * P0 height above the robot's own visual top: the default rig's. With the boom and FOV it puts
 * every build's top at 0.55–0.57 of screen height (shared/cameraRig.ts robotOnScreen; was 2.52
 * with a 12 m boom, 0.66–0.68) and P0 3.7–4.0 m above the ground, under a 4 m block's top.
 */
export const AIM_ORIGIN_RISE = CAMERA_RIGS.new.rise;
/** P0 above the hover-lifted ground point for the tallest build. */
export const AIM_ORIGIN_HEIGHT = ROBOT_VISUAL_TOP + AIM_ORIGIN_RISE;
/** Clearance kept between P0 and a low ceiling above the robot. */
export const AIM_ORIGIN_CEILING_GAP = 0.45;

/** P0 for a robot ground point, hover height and visual top (before any ceiling cap). */
export function aimOriginAt(pos: Vec3, hover: number, top: number = ROBOT_VISUAL_TOP, rise: number = AIM_ORIGIN_RISE): Vec3 {
  return [pos[0], pos[1] + hover + top + rise, pos[2]];
}
