// Third-person camera (§2.4) — Stage 7 aim model: ONE fixed aim line.
//  - The view direction is exactly the aim angles (yaw, pitch) the player's mouse sets, always.
//    Nothing turns the view or changes the FOV on its own; only the player's zoom narrows the FOV
//    (the base FOV is the player's Display setting, issue #76: framing only, same boom and line).
//  - The aim origin P0 is fixed to the robot (sim/weapons/common.ts aimOriginFor: centred, the
//    world's aimOriginRise above the robot's visual top, lowered only under a low ceiling — the same
//    function the sim uses). The camera sits on the line through P0 along the aim, behind it:
//    camera = P0 − aimDir × boom. Boom, rise and FOV come from the camera variant
//    (shared/cameraRig.ts): by default framed like the original game — boom 10 m, P0 0.8 m over the
//    robot's top, its top just under the crosshair; `?cam=old|close` offline for comparison. The camera only slides along that line, so the screen-centre
//    ray is the same line whatever the boom length, and the sim casts that very line for every
//    shot's aimed point. Game sends these angles unchanged as InputFrame.aimYaw / aimPitch.
//  - Collision only shortens the boom: a sphere cast from P0 back along the line against walls,
//    floors, ceilings, platforms, elevators and big solids. The robot's top must also be in clear
//    view from where the camera would end up, past those solids (a ramp or a block beside it) —
//    and on a sunk floor (y ≤ SUNK_FLOOR_Y) its waist too (a pit rim); if not, the boom slides in
//    further along the same line until they are (down to MIN_BOOM). (The old camera: the sunk-floor
//    check only.) Pull-in reaches the new length in
//    ~0.1 s (and never leaves the camera inside geometry meanwhile); pull-out waits 0.2 s, then
//    eases over ~0.5 s; a 0.25 m dead band stops pumping.
//  - Walls, floors and ceilings always hide what is behind them: nothing is cut away or faded, and
//    the camera never ends inside or beyond one. In a house, hall or tunnel the boom simply
//    shortens at its walls and ceiling (the original game did the same).
//  - Small things between the camera and the followed robot never move the camera: free-standing
//    pillars and posts at most THIN_MAX across (outside buildings), props, deployed devices (turrets,
//    walls) and other robots fade (to 35%) while they lie between the camera and P0 or the robot.
//    Only if the camera would end up inside one does the boom shorten anyway. A thin piece that
//    touches another (the end of a wall run) or stands in a building's footprint (a pier between
//    doorways) is wall. (The old camera: every thin piece fades, and the house the robot is in is
//    cut away — its roof and the walls toward the camera, which the boom passes through.)
//  - The followed robot fades (to 35%) when the boom is shorter than SELF_FADE_BOOM or its body
//    crosses the camera → P0 line (steep upward aim); the camera never goes anywhere else.
//  - Smoothing never lags the aim: rotation follows the mouse 1:1. P0 follows the rendered pose
//    exactly across the ground and eases vertical steps a little (ramps, elevators, ceiling cap):
//    a parallel shift of the line that settles within ~0.3 s. Recoil kicks the boom; shake is a
//    roll about the view axis plus a jiggle along the line — the centre ray never moves. Both
//    follow Settings → Accessibility (issue #61): `shakeScale` (0 = no roll, no jiggle) and
//    `recoilKick`.
// After death, spectating glides between targets; with nobody left it slowly orbits the wreck.

import * as THREE from 'three';
import { inInteriorFootprint, interiorPieces } from '../shared/maps/interiors';
import type { InteriorDef, MapPrimitive } from '../shared/maps/types';
import { MAX_AIM_PITCH_DEG } from '../shared/constants';
import { aimDir, clamp, deg2rad, lerpAngle } from '../shared/math';
import { CAMERA_RIGS, zoomFovFor, type CameraVariant, type RigGeometry } from '../shared/cameraRig';
import { robotVisualTop } from '../shared/robotLayout';
import type { RobotId, Vec3 } from '../shared/types';
import { MASK_WORLD, type ColliderTag } from '../sim/physics';
import type { Robot } from '../sim/Robot';
import type { World } from '../sim/World';
import { aimOriginFor } from '../sim/weapons/common';
import { zoomLookScale } from './lookTransfer';

/** Zoomed FOV (divided by zoomFovMult). The camera stays on the aim line. */
const ZOOM_FOV = 36;
const SPECTATE_DIST = 13.5;
/** Shortest boom (P0 → camera). */
const MIN_BOOM = 0.3;
const CAM_RADIUS = 0.3;
const MARGIN = 0.12;
/** Pull-out: wait, dead band, rate. Pull-in rate (~0.1 s). */
const OUT_HOLD = 0.2;
const OUT_BAND = 0.25;
const OUT_RATE = 6;
const IN_RATE = 35;
/** Map pieces no wider than this (both footprint sides) are thin: free-standing ones fade, never collide. */
export const THIN_MAX = 1.6;
/** The followed robot fades below this boom length. */
const SELF_FADE_BOOM = 2;
const MIN_OPACITY = 0.35;
/** Other robots whose body comes this close to the camera fade too. */
const OTHER_FADE_NEAR = 2.5;
const ROBOT_RADIUS = 1.4;
/** No solid surface closer than this to the camera (near plane 0.1 m). */
const NEAR_CLEAR = 0.18;
/**
 * The body-in-view check asks for the waist as well as the top while the robot's own floor is at
 * or below this height. Maps put the street at y = 0; pits, cuts, riverbeds and trenches sit at
 * −4 … −7. On a sunk floor the thing hiding the robot is the ground itself (the rim, a ramp), which
 * the player cannot step round or see through. At street level and above the waist may be hidden
 * by what the robot stands against (BODY_NEAR), so parapets and low cover behind it leave the boom
 * alone (the old camera: no check there).
 */
const SUNK_FLOOR_Y = -2;
/**
 * Body points the camera must see (above the robot's hover-lifted ground): the waist on a sunk
 * floor, the chest elsewhere (upper body, above what 2.2 m low cover or a 1.2 m parapet right
 * behind the robot hides from the camera), and the top − inset.
 */
const BODY_WAIST = 1.4;
const BODY_CHEST = 2.0;
/** At street level and above, solids this close to the waist point (what the robot stands against) may hide it. */
const BODY_NEAR = 2.5;
const BODY_TOP_INSET = 0.3;
/** Step of the body-in-view search along the boom. */
const BODY_STEP = 0.25;
/** bodyBoom's first, coarse step. */
const BODY_COARSE = 1;

const smooth01 = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** A map piece the camera never collides with (it fades instead): a pillar or post. */
export function isThinOccluder(p: MapPrimitive): boolean {
  if (p.kind === 'ramp' || p.size[1] < 0.3) return false;
  return p.size[0] <= THIN_MAX && p.size[2] <= THIN_MAX;
}

/** World-space bounding box of a map piece (its footprint turned by rotY). */
function boundsOf(p: MapPrimitive): [Vec3, Vec3] {
  const a = ((p.rotY ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const hx = (c * p.size[0] + s * p.size[2]) / 2;
  const hz = (s * p.size[0] + c * p.size[2]) / 2;
  const hy = p.size[1] / 2;
  return [
    [p.pos[0] - hx, p.pos[1] - hy, p.pos[2] - hz],
    [p.pos[0] + hx, p.pos[1] + hy, p.pos[2] + hz],
  ];
}

/**
 * A thin piece that stands free (a pillar, a post): no other solid piece touches it above the
 * floor it stands on. A 1 m piece between two doorways is part of its wall run, not free.
 */
export function isFreeStanding(prims: readonly MapPrimitive[], i: number): boolean {
  const [a0, a1] = boundsOf(prims[i]!);
  return !prims.some((q, j) => {
    if (j === i || q.solid === false || q.kind === 'ramp') return false;
    const [b0, b1] = boundsOf(q);
    if (Math.min(a1[1], b1[1]) - Math.max(a0[1] + 0.3, b0[1]) < 0.5) return false;
    return b0[0] <= a1[0] + 0.05 && b1[0] >= a0[0] - 0.05 && b0[2] <= a1[2] + 0.05 && b1[2] >= a0[2] - 0.05;
  });
}

/** Does segment a–b pass through a robot's body (a vertical capsule from its ground point)? */
function crossesRobot(a: Vec3, b: Vec3, ground: Vec3, top: number, radius: number): boolean {
  for (let k = 0; k <= 8; k++) {
    const t = k / 8;
    const p: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    if (p[1] < ground[1] - 0.1 || p[1] > ground[1] + top) continue;
    if (Math.hypot(p[0] - ground[0], p[2] - ground[2]) < radius) return true;
  }
  return false;
}

export interface CameraFollowOptions {
  /** The robot being followed (for recoil and death handling). */
  robot?: Robot;
  /** Following a teammate after death. */
  spectating?: boolean;
  /** Head of the build when no robot is given (sets P0's height; tests and previews). */
  head?: string;
}

export class ThirdPersonCamera {
  yaw = 0;
  pitch = -0.1;
  zoomed = false;
  zoomFovMult = 1;
  private _baseFov: number;
  /** Opacity the followed robot should be drawn at (1 = solid). */
  robotOpacity = 1;
  /** Issue #61: multiplier on the shake passed to update (Settings: camera shake, reduced motion). 0 = no roll, no jiggle. */
  shakeScale = 1;
  /** Issue #61: shots pull the camera in along the line (Settings: recoil camera kick). */
  recoilKick = true;
  /**
   * Camera variant (shared/cameraRig.ts): boom and FOV. P0 always comes from the world
   * (aimOriginFor, the world's aimOriginRise), so the aim stays true whatever the variant; Game
   * builds the world with the variant's rise so the framing is the variant's too.
   */
  readonly variant: CameraVariant;
  private readonly rig: Readonly<RigGeometry>;
  /** Current boom length (P0 → camera). */
  boom: number;
  /** View direction (always exactly aimDir(yaw, pitch), apart from the dead-orbit). */
  readonly fwd = new THREE.Vector3(0, 0, 1);
  /** The aim origin the camera used this frame. */
  origin: Vec3 = [0, 0, 0];
  private fov: number;
  private want: number;
  private readonly cam: THREE.PerspectiveCamera;
  private smoothY: number | null = null;
  private smoothXZ: [number, number] | null = null;
  private recoil = 0;
  private lastShots = new Map<number, number>();
  private followId: RobotId | null = null;
  private glide = 0;
  private orbit = 0;
  private holdOut = 0;
  private easingOut = false;
  private followedId: RobotId | null = null;
  /** Smoothed opacity of other robots (absent = 1). */
  private readonly others = new Map<RobotId, number>();
  /** Smoothed opacity of faded thin occluders by key (`p<prim>`, `r<prop>`, `d<device>`). */
  private readonly occluders = new Map<string, number>();
  private thinCache: { prims: readonly MapPrimitive[]; thin: boolean[] } | null = null;

  constructor(cam: THREE.PerspectiveCamera, variant: CameraVariant = 'new') {
    this.cam = cam;
    this.variant = variant;
    this.rig = CAMERA_RIGS[variant];
    this.boom = this.want = this.rig.boom;
    this.fov = this._baseFov = this.rig.fovDeg;
  }

  /**
   * Issue #76: the player's field of view (vertical °, Settings → Display; the variant's own by
   * default). Only the projection changes: the camera stays at the same boom on the same aim line.
   * A new value takes effect at once (no ease: it is a setting, not a camera move); the zoom
   * still eases from and to it.
   */
  get baseFov(): number {
    return this._baseFov;
  }

  set baseFov(deg: number) {
    if (deg === this._baseFov) return;
    this._baseFov = deg;
    if (!this.zoomed) this.fov = deg;
  }

  /**
   * Turn the aim by radians, as the player asks: the mouse (lookTransfer.ts mouseTurn) or the
   * pad's right stick (padMapping.ts lookDelta, rate × seconds). The caller has applied the zoom's
   * look scale (lookScale). Nothing else ever turns the player's own view.
   */
  turn(dyaw: number, dpitch: number): void {
    if (dyaw === 0 && dpitch === 0) return;
    this.yaw += dyaw;
    this.pitch = clamp(this.pitch + dpitch, -deg2rad(MAX_AIM_PITCH_DEG), deg2rad(MAX_AIM_PITCH_DEG));
  }

  /**
   * Issue #67: the multiplier on look turns right now: 1 at hipfire (whatever the field of view:
   * it only changes the framing), and zoomed the player's "Zoomed sensitivity" scaled by this
   * zoom's magnification against the standard zoom (lookTransfer.ts zoomLookScale).
   */
  lookScale(zoomSens: number): number {
    if (!this.zoomed) return 1;
    return zoomLookScale(zoomSens, this.zoomTargetFov(), zoomFovFor(ZOOM_FOV, this._baseFov));
  }

  /** The FOV the zoom narrows to (at the player's field of view). */
  private zoomTargetFov(): number {
    return zoomFovFor(ZOOM_FOV / Math.max(0.5, this.zoomFovMult), this._baseFov);
  }

  /** Smoothly follow a given aim (autoplay / spectating — not the player's own aim). */
  followAim(yaw: number, pitch: number, dt: number): void {
    const k = 1 - Math.exp(-dt * 8);
    this.yaw = lerpAngle(this.yaw, yaw, k);
    this.pitch = this.pitch + (pitch - this.pitch) * k;
  }

  /** Add a recoil kick (0..1): a short pull of the camera in along the line. */
  kick(amount: number): void {
    if (!this.recoilKick) return;
    this.recoil = Math.min(1, this.recoil + amount);
  }

  /** Thin-occluder flag per map primitive (cached per map). */
  private thinOf(world: World): boolean[] {
    const prims = world.map.primitives;
    // the old camera let wall pieces between doorways fade too; the others only free-standing ones
    // (and nothing that stands in a building's footprint: a pier between two doorways is wall)
    const old = this.variant === 'old';
    const rooms = world.map.interiors ?? [];
    if (!this.thinCache || this.thinCache.prims !== prims)
      this.thinCache = { prims, thin: prims.map((p, i) => isThinOccluder(p) && (old || (isFreeStanding(prims, i) && !rooms.some((r) => inInteriorFootprint(p, r))))) };
    return this.thinCache.thin;
  }

  /** Stage 11: the enterable house the followed robot is in (its walls and roof are cut away). */
  private room: InteriorDef | null = null;
  private roomPrims = new Map<InteriorDef, Set<number>>();
  private cutPrims: Set<number> | null = null;

  /** The house the camera's robot is inside (MapView cuts its roof and upper walls away), or null. */
  cutRoom(): InteriorDef | null {
    return this.room;
  }

  /** Ground point of the camera's robot while it is inside an interior (cutaway focus). */
  cutFocus(): Vec3 | null {
    return this.room ? this.roomFocus : null;
  }
  private roomFocus: Vec3 = [0, 0, 0];

  private updateRoom(world: World, ground: Vec3): void {
    this.roomFocus = [ground[0], ground[1], ground[2]];
    // only the old camera cuts houses away; the others keep every wall and ceiling solid and
    // shorten the boom instead (as the original game did)
    const rooms = this.variant === 'old' ? (world.map.interiors ?? []) : [];
    this.room = rooms.find((r) => ground[0] > r.min[0] + 0.3 && ground[0] < r.max[0] - 0.3 && ground[2] > r.min[1] + 0.3 && ground[2] < r.max[1] - 0.3 && ground[1] < r.top - 1 && ground[1] > (r.base ?? 0) - 1) ?? null;
    if (!this.room) {
      this.cutPrims = null;
      return;
    }
    let set = this.roomPrims.get(this.room);
    if (!set) {
      set = interiorPieces(world.map, this.room);
      this.roomPrims.set(this.room, set);
    }
    this.cutPrims = set;
  }

  /** A collider of the house that is cut away: the camera passes through it. */
  private isCut(t: ColliderTag): boolean {
    return t.kind === 'map' && !!this.cutPrims?.has(t.primIndex);
  }

  /** Is a collider a thin / small occluder (fade, never collide)? */
  private isThin(world: World, t: ColliderTag): boolean {
    if (t.kind === 'map') return !!this.thinOf(world)[t.primIndex];
    if (t.kind === 'elevator') return false;
    return true; // props, devices (turrets, deployed walls), robot parts
  }

  private occluderKey(t: ColliderTag): string | null {
    if (t.kind === 'map') return `p${t.primIndex}`;
    if (t.kind === 'prop') return `r${t.index}`;
    if (t.kind === 'device') return `d${t.entityId}`;
    return null;
  }

  /** Position the camera for a robot ground point (already interpolated). */
  update(ground: Vec3, hover: number, world: World, dt: number, shake = 0, opts: CameraFollowOptions = {}): void {
    const robot = opts.robot;
    shake *= this.shakeScale;
    const dead = robot ? !robot.alive : false;
    // --- target changes (spectating) glide instead of snapping
    if (robot && robot.id !== this.followId) {
      if (this.followId !== null) this.glide = 1;
      this.followId = robot.id;
      this.lastShots.clear();
    }
    this.glide = Math.max(0, this.glide - dt * 1.6);
    // --- recoil from the followed robot's weapons (boom kick only)
    if (robot) {
      robot.weapons.forEach((w, i) => {
        const prev = this.lastShots.get(i);
        if (prev !== undefined && w.shotsFired > prev) {
          const cls = robot.weaponStats(i)?.barrel.cls;
          this.kick(cls === 'H' ? 0.45 : cls === 'M' ? 0.22 : 0.1);
        }
        this.lastShots.set(i, w.shotsFired);
      });
    }
    this.recoil *= Math.exp(-dt * 9);
    if (dead && !opts.spectating) this.orbit += dt * 0.25;
    else this.orbit = 0;

    // --- FOV: only the player's zoom (and their field-of-view setting) changes it
    const zoom = this.zoomed && !dead && !opts.spectating;
    // the zoom keeps its magnification at the player's field of view
    const targetFov = zoom ? this.zoomTargetFov() : this._baseFov;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 14));
    if (Math.abs(this.fov - targetFov) < 0.01) this.fov = targetFov;
    if (Math.abs(this.cam.fov - this.fov) > 1e-4) {
      this.cam.fov = this.fov;
      this.cam.updateProjectionMatrix();
    }

    // --- the aim line
    const yaw = this.yaw + this.orbit;
    const d = aimDir(yaw, this.pitch);
    this.fwd.set(d[0], d[1], d[2]);
    const top = robotVisualTop(robot ? robot.loadout.head : opts.head);
    const exact = aimOriginFor(world, ground, hover, top);
    if (this.smoothY === null || Math.abs(exact[1] - this.smoothY) > 4) this.smoothY = exact[1];
    else this.smoothY += (exact[1] - this.smoothY) * (1 - Math.exp(-dt * (this.glide > 0 ? 4 : 14)));
    if (Math.abs(exact[1] - this.smoothY) < 1e-3) this.smoothY = exact[1];
    let ox = exact[0];
    let oz = exact[2];
    if (this.glide > 0 && this.smoothXZ) {
      const kg = 1 - Math.exp(-dt * 4);
      this.smoothXZ = [this.smoothXZ[0] + (ox - this.smoothXZ[0]) * kg, this.smoothXZ[1] + (oz - this.smoothXZ[1]) * kg];
      ox = this.smoothXZ[0];
      oz = this.smoothXZ[1];
    } else this.smoothXZ = [ox, oz];
    const P0: Vec3 = [ox, this.smoothY, oz];
    this.origin = P0;

    // --- boom: collide only with solid pieces; thin ones fade; a house we are in is cut away
    this.updateRoom(world, ground);
    const wantNow = opts.spectating || dead ? SPECTATE_DIST : this.rig.boom;
    this.want += (wantNow - this.want) * (1 - Math.exp(-dt * 4));
    const back: Vec3 = [-d[0], -d[1], -d[2]];
    const free = this.clearance(world, P0, back, this.want);
    let target = clamp(free >= this.want ? this.want : free - MARGIN, MIN_BOOM, this.want);
    // the robot's body must be in view from there: slide in along the line until it is (bodyBoom:
    // on a sunk floor its waist and top; elsewhere, not for the old camera, also its chest, so a
    // ramp or a block beside it never hides it while parapets and low cover behind it do not count)
    const gndH: Vec3 = [ground[0], ground[1] + hover, ground[2]];
    if (ground[1] <= SUNK_FLOOR_Y) target = this.bodyBoom(world, P0, back, target, gndH, top, true);
    else if (this.variant !== 'old') target = this.bodyBoom(world, P0, back, target, gndH, top, false);
    // never end up inside a thin piece either
    for (const h of this.thinHits(world, P0, back, target + CAM_RADIUS)) {
      if (target + CAM_RADIUS >= h.enter && target - CAM_RADIUS <= h.exit) target = Math.max(MIN_BOOM, Math.min(target, h.enter - CAM_RADIUS - MARGIN));
    }
    if (target < this.boom - 1e-3) {
      this.boom += (target - this.boom) * (1 - Math.exp(-dt * IN_RATE));
      this.holdOut = OUT_HOLD;
      this.easingOut = false;
    } else if (this.easingOut || target > this.boom + OUT_BAND) {
      if (this.holdOut > 0 && !this.easingOut) this.holdOut -= dt;
      else {
        this.easingOut = true;
        this.boom += (target - this.boom) * (1 - Math.exp(-dt * OUT_RATE));
        if (target - this.boom < 0.01) {
          this.boom = target;
          this.easingOut = false;
        }
      }
    } else this.holdOut = OUT_HOLD;
    // hard limit: never inside geometry, even while easing in
    const hard = free >= this.want ? this.want : Math.max(MIN_BOOM, free - 0.02);
    this.boom = clamp(Math.min(this.boom, hard), MIN_BOOM, Math.max(MIN_BOOM, this.want));

    // --- place the camera on the line (recoil and shake move it along the line only)
    let b = this.boom;
    const jiggle = shake > 0 ? (Math.random() - 0.5) * shake * 0.3 : 0;
    b = clamp(b - this.recoil * 0.35 + jiggle, MIN_BOOM, hard);
    // the near plane must never touch a surface: step in while one is within NEAR_CLEAR
    let stepped = 0;
    for (let n = 0; n < 12 && b > MIN_BOOM && this.touches(world, [P0[0] - d[0] * b, P0[1] - d[1] * b, P0[2] - d[2] * b]); n++) {
      b = Math.max(MIN_BOOM, b - 0.2);
      stepped += 0.2;
    }
    if (stepped > 0) this.boom = Math.max(MIN_BOOM, Math.min(this.boom, this.boom - stepped));
    const cp = this.cam.position;
    cp.set(P0[0] - d[0] * b, P0[1] - d[1] * b, P0[2] - d[2] * b);
    // orientation straight from the angles (never from positions): looking along
    // aimDir(yaw, pitch) is Euler YXZ (pitch, yaw + π, roll) for a camera that looks down −Z
    const roll = shake > 0 ? (Math.random() - 0.5) * shake * 0.05 : 0;
    this.cam.rotation.set(this.pitch, yaw + Math.PI, roll, 'YXZ');
    this.cam.updateMatrixWorld();

    // --- fades: the followed robot, other robots, thin occluders
    const cpos: Vec3 = [cp.x, cp.y, cp.z];
    const gnd: Vec3 = [ground[0], ground[1] + hover, ground[2]];
    let wantOpacity = 1;
    if (b < SELF_FADE_BOOM + 0.2) wantOpacity = MIN_OPACITY + (1 - MIN_OPACITY) * smooth01((b - 1.4) / (SELF_FADE_BOOM + 0.2 - 1.4));
    if (crossesRobot(cpos, P0, gnd, top, 1.2)) wantOpacity = MIN_OPACITY;
    this.robotOpacity += (wantOpacity - this.robotOpacity) * (1 - Math.exp(-dt * 12));
    if (Math.abs(this.robotOpacity - wantOpacity) < 0.01) this.robotOpacity = wantOpacity;
    this.fadeOthers(world, robot?.id ?? null, cpos, P0, gnd, dt);
    this.fadeOccluders(world, cpos, P0, gnd, top, dt);
  }

  /** Opacity a robot view should be drawn at (the followed robot or any other). */
  opacityOf(id: RobotId): number {
    return id === this.followedId ? this.robotOpacity : (this.others.get(id) ?? 1);
  }

  /** Thin occluders currently faded, by key (`p<prim>`, `r<prop>`, `d<device>`) → opacity. */
  occluderFades(): ReadonlyMap<string, number> {
    return this.occluders;
  }

  /** Other robots between the camera and P0 / the followed robot, or very near the camera, fade. */
  private fadeOthers(world: World, followed: RobotId | null, cpos: Vec3, P0: Vec3, gnd: Vec3, dt: number): void {
    this.followedId = followed;
    const k = 1 - Math.exp(-dt * 10);
    const chest: Vec3 = [gnd[0], gnd[1] + 1.4, gnd[2]];
    for (const r of world.robots) {
      if (r.id === followed) continue;
      let want = 1;
      if (r.alive) {
        const g: Vec3 = [r.pos[0], r.pos[1] + r.hoverHeight, r.pos[2]];
        const top = robotVisualTop(r.loadout.head);
        if (crossesRobot(cpos, P0, g, top, ROBOT_RADIUS) || crossesRobot(cpos, chest, g, top, ROBOT_RADIUS)) want = MIN_OPACITY;
        else {
          const c: Vec3 = [g[0], g[1] + 1.4, g[2]];
          const body = Math.max(0, Math.hypot(c[0] - cpos[0], c[2] - cpos[2]) - 1.1);
          const near = Math.hypot(body, Math.max(0, Math.abs(c[1] - cpos[1]) - 1.5));
          if (near < OTHER_FADE_NEAR) want = MIN_OPACITY + (1 - MIN_OPACITY) * smooth01((near - 1.0) / (OTHER_FADE_NEAR - 1.0));
        }
      }
      const cur = this.others.get(r.id) ?? 1;
      const next = cur + (want - cur) * k;
      if (next > 0.995 && want === 1) this.others.delete(r.id);
      else this.others.set(r.id, next);
    }
  }

  /** Thin pieces, props and devices on the camera's lines to P0 and to the robot fade. */
  private fadeOccluders(world: World, cpos: Vec3, P0: Vec3, gnd: Vec3, top: number, dt: number): void {
    const hit = new Set<string>();
    const targets: Vec3[] = [P0, [gnd[0], gnd[1] + top - 0.3, gnd[2]], [gnd[0], gnd[1] + 1.4, gnd[2]], [gnd[0], gnd[1] + 0.5, gnd[2]]];
    for (const t of targets) {
      const dx = t[0] - cpos[0];
      const dy = t[1] - cpos[1];
      const dz = t[2] - cpos[2];
      const l = Math.hypot(dx, dy, dz);
      if (l < 0.05) continue;
      for (const h of this.thinHits(world, cpos, [dx / l, dy / l, dz / l], l)) if (h.key) hit.add(h.key);
    }
    const k = 1 - Math.exp(-dt * 10);
    for (const key of hit) this.occluders.set(key, (this.occluders.get(key) ?? 1) + (MIN_OPACITY - (this.occluders.get(key) ?? 1)) * k);
    for (const [key, v] of this.occluders) {
      if (hit.has(key)) continue;
      const next = v + (1 - v) * k;
      if (next > 0.995) this.occluders.delete(key);
      else this.occluders.set(key, next);
    }
  }

  /** Thin colliders along a ray (up to 8), with entry and exit distances. */
  private thinHits(world: World, o: Vec3, d: Vec3, len: number): { enter: number; exit: number; key: string | null }[] {
    const out: { enter: number; exit: number; key: string | null }[] = [];
    const seen = new Set<ColliderTag>();
    for (let n = 0; n < 8; n++) {
      const h = world.physics.raycast(o, d, len, MASK_WORLD, (t) => !this.isThin(world, t) || seen.has(t) || this.isCut(t));
      if (!h) break;
      seen.add(h.tag);
      const ex = world.physics.exitDistance(h.collider, h.point, d, len - h.distance + 3);
      out.push({ enter: h.distance, exit: h.distance + (ex ?? 0.5), key: this.occluderKey(h.tag) });
    }
    return out;
  }

  /**
   * Longest boom ≤ `from` (down to MIN_BOOM) at which the robot's body is in clear view of the
   * camera past solid pieces (thin and cut-away pieces do not count: they fade or are not drawn).
   * The boom ray from P0 alone misses solids between the camera and the BODY: a pit rim when the
   * robot stands in a pit, a ramp or a block beside it. On a sunk floor: the waist and the top.
   * Elsewhere: the top and the chest, and the waist past anything within BODY_NEAR of it — low
   * cover, a parapet or a kerb the robot stands against may hide its waist (that is what they are
   * for), a ramp's side or a block farther off may not. Not the feet: kerbs, parapets and the
   * edge of the robot's own floor may hide the wheels without the robot being lost. Steps in by
   * BODY_STEP from the given length; the existing pull-in / dead band smooth the result.
   */
  private bodyBoom(world: World, P0: Vec3, back: Vec3, from: number, gnd: Vec3, top: number, sunk: boolean): number {
    // [point, metres before it in which a solid does not count]
    const points: [Vec3, number][] = [
      [[gnd[0], gnd[1] + top - BODY_TOP_INSET, gnd[2]], 0],
      [[gnd[0], gnd[1] + BODY_WAIST, gnd[2]], sunk ? 0 : BODY_NEAR],
    ];
    if (!sunk) points.push([[gnd[0], gnd[1] + BODY_CHEST, gnd[2]], 0]);
    const ignore = (t: ColliderTag): boolean => this.isThin(world, t) || this.isCut(t);
    const seen = (b: number): boolean => {
      const c: Vec3 = [P0[0] + back[0] * b, P0[1] + back[1] * b, P0[2] + back[2] * b];
      for (const [p, near] of points) {
        const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
        const l = Math.hypot(d[0], d[1], d[2]) - near;
        if (l > 1e-3 && world.physics.raycast(c, d, l, MASK_WORLD, ignore)) return false;
      }
      return true;
    };
    // in steps of 1 m, then back out in BODY_STEPs inside the step that found it (a third of the
    // casts of stepping by BODY_STEP all the way when the body is hidden from far out)
    for (let b = from; b > MIN_BOOM; b -= BODY_COARSE) {
      if (!seen(b)) continue;
      for (let f = Math.min(from, b + BODY_COARSE) - BODY_STEP; f > b + 1e-6; f -= BODY_STEP) if (seen(f)) return f;
      return b;
    }
    return MIN_BOOM;
  }

  /** Is a solid surface within NEAR_CLEAR of a camera spot (one ball overlap query)? */
  private touches(world: World, c: Vec3): boolean {
    return world.physics.nearSolid(c, NEAR_CLEAR, MASK_WORLD, (t) => this.isThin(world, t) || this.isCut(t));
  }

  /** Free distance along a boom direction for a sphere of CAM_RADIUS (centre + four offset rays), solids only. */
  private clearance(world: World, from: Vec3, dir: Vec3, len: number): number {
    const up: Vec3 = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const sx = dir[1] * up[2] - dir[2] * up[1];
    const sy = dir[2] * up[0] - dir[0] * up[2];
    const sz = dir[0] * up[1] - dir[1] * up[0];
    const sl = Math.hypot(sx, sy, sz) || 1;
    const side: Vec3 = [sx / sl, sy / sl, sz / sl];
    const vup: Vec3 = [side[1] * dir[2] - side[2] * dir[1], side[2] * dir[0] - side[0] * dir[2], side[0] * dir[1] - side[1] * dir[0]];
    let best = len + CAM_RADIUS;
    const ignore = (t: ColliderTag): boolean => this.isThin(world, t) || this.isCut(t);
    for (const [a, c] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = CAM_RADIUS * 0.85;
      const o: Vec3 = [from[0] + (side[0] * a + vup[0] * c) * r, from[1] + (side[1] * a + vup[1] * c) * r, from[2] + (side[2] * a + vup[2] * c) * r];
      const hit = world.physics.raycast(o, dir, len + CAM_RADIUS, MASK_WORLD, ignore);
      if (hit && hit.distance < best) best = hit.distance;
    }
    return best - CAM_RADIUS;
  }
}
