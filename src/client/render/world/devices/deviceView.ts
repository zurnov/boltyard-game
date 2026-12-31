// Per-frame motion of a deployed device model (deviceModels.ts) from sim state:
//  turret   drops in, unfolds its legs, raises and unfolds its head (activationDelay), then aims at
//           the sim's target (turretAim.ts) or sweeps while idle; recoil / spin when it fires
//           (`fired`, from the sim's shot events); scorched, then burning, as its hp drops (the
//           robot material's damage levels); flickers in its last 3 s
//  mine     sinks while arming, its team lamp blinks (fast while arming, slow when armed);
//           hidden from the enemy once buried
//  bulkhead posts rise out of the floor and the panel grows; the panel fades with hp and blinks
//           when it is about to expire
// Turrets are bone transforms on one skinned mesh, uploaded only on frames where a bone or the
// turret moved (an idle turret glances between bearings and holds still in between, so at rest it
// uploads nothing). Mines and the bulkhead are plain meshes: a transform on the model, the mine's
// lamp a swap between two shared geometries. No per-frame geometry, no new materials (the damage
// materials are the shared robot-material cache), no per-frame allocation.

import * as THREE from 'three';
import { getDevice } from '../../../../shared/catalog';
import { MODULE_BOXES } from '../../../../shared/robotLayout';
import type { Team, Vec3 } from '../../../../shared/types';
import type { World } from '../../../../sim/World';
import { withDamage } from '../../materials/robotMaterial';
import { approach } from '../../parts/kit';
import { buildDeviceModel, TURRET_LEGS, TURRET_LOOK, turretLegAngle } from './deviceModels';
import { TURRET_MOUNTS, turretAimAngles, type TurretAngles, type TurretVariant } from './turretAim';

type DeviceEntity = World['devices'][number];

export interface DeviceView {
  root: THREE.Group;
  update(e: DeviceEntity, world: World, time: number, dt: number, viewerTeam: Team): void;
  /** The sim fired from this device (shot, flame tick, rocket). */
  fired(): void;
  /** Where the sim fires from (pivot), for matching shot events to a turret; null for non-turrets. */
  firePoint(e: DeviceEntity): Vec3 | null;
  /** Detail level from the camera distance (m). */
  setDistance(d: number): void;
  /** Free this view's own GPU objects (its skeleton's bone texture, the bulkhead panel). */
  dispose(): void;
}

const smooth = (t: number): number => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};
const span = (t: number, a: number, b: number): number => smooth((t - a) / (b - a));
/** Shortest signed angle from a to b. */
const dAngle = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** Damage level of the robot material for a device at this hp fraction (robots: 1 below 50%, 2 below 25%). */
export function damageLevel(hpFrac: number): number {
  return hpFrac < 0.25 ? 2 : hpFrac < 0.5 ? 1 : 0;
}

const hpFracOf = (e: DeviceEntity): number => (e.maxHp > 0 ? e.hp / e.maxHp : 1);
/** Seconds left before the device expires (99: no time limit). */
const timeLeft = (e: DeviceEntity): number => (e.ttl !== null ? e.ttl - e.age : 99);
const noFire = { fired(): void {}, firePoint: (): Vec3 | null => null };
/** An idle turret's glances around its last bearing (rad), one every 3 s. */
const IDLE_GLANCES = [0, 0.6, -0.45, 0.25];

/** Where the sim aims at a robot (its body box centre, World.moduleBox), written into `out`. */
function bodyCenterInto(out: Vec3, r: { pos: Vec3; upperYaw: number; hoverHeight: number }): Vec3 {
  const o = MODULE_BOXES.body.offset;
  const c = Math.cos(r.upperYaw);
  const s = Math.sin(r.upperYaw);
  out[0] = r.pos[0] + o[0] * c + o[2] * s;
  out[1] = r.pos[1] + o[1] + r.hoverHeight;
  out[2] = r.pos[2] - o[0] * s + o[2] * c;
  return out;
}

export function makeDeviceView(e: DeviceEntity): DeviceView | null {
  let params: ReturnType<typeof getDevice>['params'];
  try {
    params = getDevice(e.deviceId).params;
  } catch {
    return null;
  }
  const model = buildDeviceModel(e.deviceId, e.team);
  if (!model) return null;
  const { root, mesh, bones } = model;
  const baseMat = mesh.material as THREE.Material;
  let dmg = 0;
  const setDamage = (hpFrac: number): void => {
    const lvl = damageLevel(hpFrac);
    if (lvl === dmg) return;
    dmg = lvl;
    const m = withDamage(baseMat, lvl);
    for (const x of model.meshes) x.material = m;
  };
  const setDistance = model.setDetail;
  const dispose = (): void => {
    if (mesh instanceof THREE.SkinnedMesh) mesh.skeleton.dispose();
    if (model.panel) {
      model.panel.geometry.dispose();
      (model.panel.material as THREE.Material).dispose();
    }
  };
  const lifeFlicker = (ent: DeviceEntity, time: number): boolean => timeLeft(ent) > 3 || Math.sin(time * 20) > -0.3;

  if (params.kind === 'turret') {
    const variant = params.variant as TurretVariant;
    const mount = TURRET_MOUNTS[variant];
    const delay = Math.max(0.1, params.activationDelay);
    const yawB = bones.get('yaw')!;
    const pitchB = bones.get('pitch')!;
    const kick = bones.get('kick') ?? null;
    const spin = bones.get('spin') ?? null;
    const legs = Array.from({ length: TURRET_LEGS.count }, (_, i) => bones.get(`leg${i}`)!);
    const yawRest = yawB.position.y;
    const legAxis = legs.map((_, i) => {
      const a = turretLegAngle(i);
      // the tangent of the hinge circle: folding up turns the leg about it
      return new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    });
    // per-frame scratch (posing allocates nothing)
    const aim: TurretAngles = { yaw: 0, pitch: 0 };
    const at: Vec3 = [0, 0, 0];
    const { kick: kickLen, rise: riseLen } = TURRET_LOOK[variant];
    let yaw = e.yaw;
    let pitch = 0;
    let kv = 0;
    let sv = 0;
    const seed = (e.id * 0.618) % 1;
    // last uploaded pose: root x, y, z, yaw, pitch, mast, legs, kick, spin (the skeleton goes to
    // the GPU only when one of them changed)
    const last = new Float64Array(9).fill(NaN);
    let moved = false;
    const put = (i: number, v: number): void => {
      if (last[i] !== v) {
        last[i] = v;
        moved = true;
      }
    };
    return {
      root,
      setDistance,
      dispose,
      fired() {
        kv = 1;
        sv = 1;
      },
      firePoint(ent) {
        return [ent.pos[0], ent.pos[1] + mount.pivotY, ent.pos[2]];
      },
      update(ent, world, time, dt) {
        const t = ent.age / delay;
        // drop in (first 0.25 s), legs out, head up, head unfolds
        const drop = Math.max(0, 1 - ent.age / 0.22);
        root.position.y += drop * drop * 0.5;
        const legOut = span(t, 0.05, 0.4);
        for (let i = 0; i < legs.length; i++) legs[i]!.quaternion.setFromAxisAngle(legAxis[i]!, (1 - legOut) * 1.25);
        const rise = span(t, 0.3, 0.7);
        yawB.position.y = yawRest - (1 - rise) * riseLen;
        let wantYaw: number;
        let wantPitch: number;
        if (t < 1) {
          // stowed nose-down, unfolds level, then a quick look left and right
          wantYaw = ent.yaw + Math.sin(span(t, 0.7, 1) * Math.PI * 2) * 0.6;
          wantPitch = -0.95 * (1 - span(t, 0.45, 0.8));
          yaw = wantYaw;
          pitch = wantPitch;
        } else {
          const target = typeof ent.data['target'] === 'number' ? world.getRobot(ent.data['target'] as number) : undefined;
          if (target && target.alive) {
            turretAimAngles(aim, variant, ent.pos, bodyCenterInto(at, target), target.vel);
            wantYaw = aim.yaw;
            wantPitch = aim.pitch;
          } else {
            // idle: glances between a few bearings around the last one every 3 s, barrel a touch
            // down, and holds still in between (a still turret uploads nothing)
            wantYaw = ent.yaw + IDLE_GLANCES[Math.floor(time / 3 + seed * IDLE_GLANCES.length) % IDLE_GLANCES.length]!;
            wantPitch = -0.06;
          }
          yaw += dAngle(yaw, wantYaw) * (1 - Math.exp(-16 * dt));
          pitch = approach(pitch, wantPitch, 14, dt);
          // settle exactly once close (the easing never quite arrives)
          if (Math.abs(dAngle(yaw, wantYaw)) < 2e-4) yaw = wantYaw;
          if (Math.abs(pitch - wantPitch) < 2e-4) pitch = wantPitch;
        }
        yawB.rotation.y = yaw;
        pitchB.rotation.x = -pitch;
        kv = Math.max(0, kv - dt * 7);
        if (kick) kick.position.z = (kick.userData.rest?.z ?? kick.position.z) - kv * kv * kickLen;
        if (spin) {
          sv = Math.max(0, sv - dt * 1.4);
          spin.rotation.z += dt * 28 * sv;
        }
        moved = false;
        put(0, root.position.x);
        put(1, root.position.y);
        put(2, root.position.z);
        put(3, yaw);
        put(4, pitch);
        put(5, yawB.position.y);
        put(6, legOut);
        put(7, kick ? kick.position.z : 0);
        put(8, spin ? spin.rotation.z : 0);
        if (moved) model.touch();
        setDamage(hpFracOf(ent));
        root.visible = lifeFlicker(ent, time);
      },
    };
  }

  if (params.kind === 'mine') {
    const body = model.body;
    const armTime = params.armTime;
    return {
      root,
      setDistance,
      dispose,
      ...noFire,
      update(ent, _world, time, _dt, viewer) {
        const buried = ent.data['buried'] === true;
        const armed = ent.data['armed'] === true;
        root.visible = !buried || ent.team === viewer;
        root.rotation.y = ent.yaw;
        // screws itself into the ground while arming (owners keep seeing the cap)
        const sink = armed ? 0.13 : Math.min(0.13, (ent.age / armTime) * 0.13);
        body.position.y = -sink;
        model.setLamp!(Math.sin(time * (armed ? 4 : 14)) > 0);
        setDamage(hpFracOf(ent));
      },
    };
  }

  if (params.kind === 'bulkhead') {
    const panel = model.panel!;
    const frame = model.body;
    const height = params.height;
    return {
      root,
      setDistance,
      dispose,
      ...noFire,
      update(ent, _world, time) {
        root.rotation.y = ent.yaw;
        const u = (panel.material as THREE.ShaderMaterial).uniforms;
        u.uTime!.value = time;
        // posts rise out of the floor, then the panel grows
        frame.position.y = -(1 - smooth(ent.age / 0.3)) * (height + 0.45);
        const grow = Math.min(1, Math.max(0, (ent.age - 0.15) / 0.3));
        panel.visible = grow > 0;
        panel.scale.set(1, Math.max(1e-3, grow), 1);
        panel.position.y = (height * grow) / 2;
        const left = timeLeft(ent);
        const hpFrac = hpFracOf(ent);
        u.uFade!.value = (left < 2 ? 0.5 + 0.5 * Math.sin(time * 18) : 1) * (0.55 + 0.45 * hpFrac);
        setDamage(hpFrac);
      },
    };
  }
  return null;
}
