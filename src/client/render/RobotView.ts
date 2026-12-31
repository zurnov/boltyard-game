// Battle visual for one robot: wraps buildRobotModel(loadout), interpolates between sim
// ticks, animates the chassis, recoils weapons on each shot, shows damage states driven by
// module health (scorch < 50%, burning < 25%), tears off destroyed weapons / heads as
// tumbling debris, sags a broken chassis, hides veiled enemies and leaves a smouldering
// wreck when the robot dies. On terrain the chassis tilts with the ground (robotTilt.ts, visual
// only: the upper body, the aim line and the camera never tilt).
//
// Effects (A3) read damageEmitters(): the active smoke / spark / fire anchors.

import * as THREE from 'three';
import { lerpAngle, rotateYaw } from '../../shared/math';
import type { ModuleSlot, Team, Vec3 } from '../../shared/types';
import { MAX_WEAPONS, weaponSlot } from '../../shared/types';
import type { Robot } from '../../sim/Robot';
import { weaponAimAngles } from '../../sim/weapons/common';
import type { World } from '../../sim/World';
import { poseOf, type RobotPose } from '../match/pose';
import { robotUniforms } from './materials/robotMaterial';
import { buildRobotModel, TEAM_COLORS, type DamageEmitter, type RobotModel, type RobotPoseAngles } from './robotModel';
import { tagRobotShadow } from './shadows/SunShadows';
import { applyChassisTilt, chassisTilt, groundNormal, smoothNormal } from './robotTilt';
import { bakeTerrain, terrainContains, terrainHeightAt } from '../../shared/maps/terrain';
import type { RobotFeet } from './shadows/blobShadows';

export { TEAM_COLORS };
export type { DamageEmitter };
export { poseOf, type RobotPose };

interface Debris {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  age: number;
  floorY: number;
}

const UP: Vec3 = [0, 1, 0];

const SLOTS: ModuleSlot[] = ['chassis', 'body', 'head', 'weapon0', 'weapon1', 'weapon2', 'weapon3'];

export class RobotView {
  readonly root = new THREE.Group();
  readonly robotId: number;
  readonly model: RobotModel;
  private readonly marker: THREE.Mesh;
  private wrecked = false;
  /** The pose drawn by the last update (faceAim redraws it against the camera). */
  private pose: RobotPoseAngles | null = null;
  private showMarker: boolean;
  private lastPos: Vec3 | null = null;
  private time = 0;
  private shots: number[] = [];
  private mounted: boolean[] = [];
  private headUp = true;
  private debris: Debris[] = [];
  private readonly isLocal: boolean;
  /** The robot's ground point (interpolated) and whether it stands on something, as of the last update. */
  private readonly feet: RobotFeet = { x: 0, y: 0, z: 0, grounded: true };
  /** The ground normal the chassis is drawn tilted to (eased, robotTilt.ts). */
  private tilt: Vec3 = UP;

  constructor(robot: Robot, isLocal: boolean) {
    this.robotId = robot.id;
    this.showMarker = !isLocal;
    this.model = buildRobotModel(robot.loadout, { team: robot.team });
    // The player's own robot is what they look at all match: always full detail (owner request:
    // its detail must never change with camera distance). Others: by size on screen.
    this.isLocal = isLocal;
    if (isLocal) this.model.keepFullDetail?.();
    // Other robots draw each detail level as one merged mesh: one draw call per robot, not one per part.
    else this.model.drawMerged?.();
    // Other robots cast their sun shadow from low-detail proxies; the player's own from what is drawn.
    this.model.setShadowDetail?.(isLocal ? 'full' : 'proxy');
    // In battle the split sun (render/shadows/SunShadows.ts) moves robots between its near map
    // (cast from what is drawn) and its far-robot map (proxies) as they enter and leave the near box.
    // With Shadows Off it puts a blob at the robot's feet instead (render/shadows/blobShadows.ts).
    tagRobotShadow(this.root, { own: isLocal, setShadowDetail: (mode) => this.model.setShadowDetail?.(mode), feet: () => this.feet });
    this.root.add(this.model.root);
    const mg = new THREE.OctahedronGeometry(0.13, 0);
    mg.scale(1, 1.6, 1);
    this.marker = new THREE.Mesh(mg, new THREE.MeshBasicMaterial({ color: TEAM_COLORS[robot.team] }));
    this.marker.position.y = 3.6;
    this.marker.visible = this.showMarker;
    this.root.add(this.marker);
    for (let i = 0; i < MAX_WEAPONS; i++) {
      this.shots.push(robot.weapons[i]?.shotsFired ?? 0);
      this.mounted.push(!!robot.weapons[i]?.mounted);
    }
  }

  private readonly aim: ({ yaw: number; pitch: number } | null)[] = [];

  /**
   * The player's own robot, while a controller aims it (Game): draw its upper body against the camera's yaw of this
   * frame, keeping the turn lag the sim shows (upper body behind its aim, the shell's turn-rate
   * cap). Between 60 Hz sim ticks the interpolated aim is sampled at uneven times against the
   * frame, so drawn from the sim alone the body wobbled against the view while turning (measured
   * with scripts/pad-feel.mjs: 0.2–0.9° RMS at 200°/s). Visual only: the sim and the shots are
   * untouched. Call after update().
   */
  faceAim(yaw: number): void {
    const p = this.pose;
    if (!p) return;
    const ay = p.aimYaw ?? p.upperYaw;
    const lag = Math.atan2(Math.sin(ay - p.upperYaw), Math.cos(ay - p.upperYaw));
    this.model.setPose({ ...p, aimYaw: yaw, upperYaw: yaw - lag });
  }

  /**
   * `viewerTeam`: the local player's team (veiled enemies are hidden from it). `world`: when
   * given, each weapon mount turns toward the single crosshair point (sim weaponAimAngles —
   * the same angles the sim fires along, for local, bot and online-remote robots alike).
   */
  update(r: Robot, prev: RobotPose, cur: RobotPose, alpha: number, dt: number, viewerTeam: Team, world?: World): void {
    this.time += dt;
    robotUniforms.uTime.value = performance.now() / 1000;
    this.updateDebris(dt);
    const x = prev.pos[0] + (cur.pos[0] - prev.pos[0]) * alpha;
    const y = prev.pos[1] + (cur.pos[1] - prev.pos[1]) * alpha;
    const z = prev.pos[2] + (cur.pos[2] - prev.pos[2]) * alpha;
    this.root.position.set(x, y + r.hoverHeight, z);
    this.feet.x = x;
    this.feet.y = y;
    this.feet.z = z;
    this.feet.grounded = r.grounded || !r.alive;
    const chassisYaw = lerpAngle(prev.chassisYaw, cur.chassisYaw, alpha);
    const upperYaw = lerpAngle(prev.upperYaw, cur.upperYaw, alpha);
    for (let i = 0; i < MAX_WEAPONS; i++) {
      let a: { yaw: number; pitch: number } | null = null;
      if (world && r.alive && r.weapons[i]?.mounted) {
        try {
          a = weaponAimAngles(world, r, i);
        } catch {
          a = null; // e.g. a world without physics: arms stay straight
        }
      }
      this.aim[i] = a;
    }
    this.pose = {
      weaponAim: this.aim,
      chassisYaw,
      upperYaw,
      aimPitch: prev.aimPitch + (cur.aimPitch - prev.aimPitch) * alpha,
      aimYaw: cur.aimYaw !== undefined && prev.aimYaw !== undefined ? lerpAngle(prev.aimYaw, cur.aimYaw, alpha) : r.aimYaw,
    };
    this.model.setPose(this.pose);

    // issue #90: the chassis follows the ground under it on terrain (eased; level elsewhere)
    const broken = r.modules.chassis.destroyed && r.juryRig > 0;
    const terrain = world?.map.terrain ? bakeTerrain(world.map.terrain) : null;
    let ground: Vec3 = UP;
    if (terrain && (r.grounded || !r.alive) && terrainContains(terrain, x, z) && Math.abs(y - terrainHeightAt(terrain, x, z)) < 0.35) ground = groundNormal(terrain, x, z, chassisYaw) ?? UP;
    this.tilt = smoothNormal(this.tilt, ground, dt);
    const wreck = !r.alive;
    applyChassisTilt(this.model.chassisPivot, chassisYaw, wreck ? 0.1 : broken ? 0.08 : 0, wreck || broken ? -0.12 : 0, chassisTilt(this.tilt));

    if (!r.alive) {
      if (!this.wrecked) this.setWrecked(true);
      this.lastPos = null;
      return;
    }
    if (this.wrecked) this.setWrecked(false);
    const veiled = r.effects.veil > 0 && r.team !== viewerTeam;
    this.root.visible = !veiled;
    this.marker.visible = this.showMarker && !veiled;

    // Lost head / weapons: hide the module and throw a loose copy off the robot.
    const headUp = !r.modules.head.destroyed;
    if (this.headUp && !headUp) this.tearOff('head', y);
    this.headUp = headUp;
    this.model.setModuleVisible('head', headUp);
    for (let i = 0; i < MAX_WEAPONS; i++) {
      const w = r.weapons[i];
      const on = !!w?.mounted;
      if (this.mounted[i] && !on) this.tearOff(weaponSlot(i), y);
      this.mounted[i] = on;
      this.model.setModuleVisible(weaponSlot(i), on);
      if (w && w.shotsFired > (this.shots[i] ?? 0)) this.model.fire?.(i);
      this.shots[i] = w?.shotsFired ?? 0;
    }
    // Damage looks from module health.
    for (const s of SLOTS) {
      const m = r.modules[s];
      if (!m || !m.present) continue;
      const f = m.max > 0 ? m.hp / m.max : 1;
      this.model.setDamage?.(s, m.destroyed ? 2 : f < 0.25 ? 2 : f < 0.5 ? 1 : 0);
    }

    const pos: Vec3 = [x, y, z];
    let localVel: [number, number] = [0, 0];
    let speed = 0;
    if (this.lastPos && dt > 0) {
      const v: Vec3 = [(pos[0] - this.lastPos[0]) / dt, 0, (pos[2] - this.lastPos[2]) / dt];
      const lv = rotateYaw(v, -chassisYaw);
      localVel = [lv[0], lv[2]];
      speed = lv[2];
    }
    this.lastPos = pos;
    if (broken) {
      localVel = [0, 0];
      speed = 0;
    }
    this.model.animate({
      time: this.time,
      dt,
      speed,
      localVel,
      grounded: r.grounded,
      firing: r.weapons.some((w) => w?.firing),
      spin: 0,
      // per weapon: firing + spin-up (a `spinup` barrel's state when the sim exposes one)
      // (Sunbeam: beamOn keeps the lens blazing for as long as the beam is on)
      weapons: r.weapons.map((w) => (w ? { firing: !!w.firing || !!(w as { beamOn?: boolean }).beamOn, spin: (w as { spin?: number }).spin } : null)),
    });
  }

  /**
   * Detail level from this robot's height on screen (other robots; the player's own stays at full
   * detail). `viewportHeight` in CSS pixels, `pixelRatio` the renderer's.
   */
  updateDetail(camera: THREE.PerspectiveCamera, viewportHeight: number, pixelRatio: number): void {
    if (this.isLocal || !this.root.visible) return;
    this.model.setDetailFromView?.(camera, viewportHeight, pixelRatio);
  }

  /**
   * World position of weapon i's muzzle (for muzzle flashes / cone visuals). `j` picks the barrel
   * of a Twin (0 = robot's left, 1 = right — same k as shared twinMuzzleOffset).
   */
  muzzleWorld(i: number, out = new THREE.Vector3(), j = 0): THREE.Vector3 {
    return this.model.muzzleWorld(i, out, j);
  }

  /** Barrels on weapon i (2 on a Twin, 1 otherwise, 0 when empty). */
  muzzleCount(i: number): number {
    return this.model.muzzleCount?.(i) ?? 1;
  }

  /** Active damage effect anchors: sparks under 50%, smoke under 25%, smoke + fire on a wreck. */
  damageEmitters(): DamageEmitter[] {
    if (!this.root.visible) return [];
    return this.model.emitters?.() ?? [];
  }

  private tearOff(slot: ModuleSlot, groundY: number): void {
    const parent = this.root.parent;
    const obj = this.model.buildDebris?.(slot);
    if (!parent || !obj) return;
    parent.updateWorldMatrix(true, false);
    // into the parent's space
    const inv = parent.matrixWorld.clone().invert();
    obj.applyMatrix4(inv);
    parent.add(obj);
    const out = new THREE.Vector3(slot === 'head' ? 0 : Number(slot.slice(6)) % 2 === 0 ? 1 : -1, 0, 0).applyQuaternion(obj.quaternion);
    this.debris.push({
      obj,
      vel: new THREE.Vector3(out.x * 2.2 + (Math.random() - 0.5), 3.5 + Math.random() * 1.5, out.z * 2.2 + (Math.random() - 0.5)),
      spin: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9),
      age: 0,
      floorY: groundY + 0.15,
    });
  }

  private updateDebris(dt: number): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]!;
      d.age += dt;
      if (d.age < 3.2) {
        d.vel.y -= 14 * dt;
        d.obj.position.addScaledVector(d.vel, dt);
        if (d.obj.position.y < d.floorY && d.vel.y < 0) {
          d.obj.position.y = d.floorY;
          d.vel.y *= -0.35;
          d.vel.x *= 0.55;
          d.vel.z *= 0.55;
          d.spin.multiplyScalar(0.5);
        }
        d.obj.rotation.x += d.spin.x * dt;
        d.obj.rotation.y += d.spin.y * dt;
        d.obj.rotation.z += d.spin.z * dt;
      } else {
        d.obj.position.y -= dt * 0.25; // sink into the ground
      }
      if (d.age > 5) {
        d.obj.removeFromParent();
        this.debris.splice(i, 1);
      }
    }
  }

  private setWrecked(on: boolean): void {
    this.wrecked = on;
    this.root.visible = true;
    this.marker.visible = !on && this.showMarker;
    this.model.setWrecked?.(on);
  }

  setMarkerVisible(v: boolean): void {
    this.showMarker = v;
    this.marker.visible = v && !this.wrecked;
  }

  dispose(): void {
    for (const d of this.debris) d.obj.removeFromParent();
    this.debris = [];
    this.model.dispose();
  }
}
