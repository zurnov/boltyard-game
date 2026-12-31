// Seam: turret aiming as a pure function (client: render/world/devices/turretAim.ts).
// Turret pose + target → head yaw and pitch within the mount's limits, and a muzzle that lies on
// the sim's own shot line (the sim is the independent source: its `shot` events and spawned
// projectiles say where a turret really fires from and to).
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../src/shared/types';
import type { World } from '../src/sim/World';
import { loadout, makeArena, place, run, spec } from './helpers';

type Variant = 'pal' | 'torch' | 'lob';
interface Aim {
  yaw: number;
  pitch: number;
  pivot: Vec3;
  muzzle: Vec3;
}
interface AimModule {
  TURRET_MOUNTS: Record<Variant, { pivotY: number; muzzle: number; minPitch: number; maxPitch: number }>;
  turretAim(variant: Variant, pos: Vec3, target: Vec3, targetVel?: Vec3): Aim;
}
const aimPath = '../src/client/render/world/devices/turretAim.ts';
const load = async (): Promise<AimModule> => (await import(/* @vite-ignore */ aimPath)) as AimModule;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const along = (from: Vec3, to: Vec3, d: number): Vec3 => {
  const v = sub(to, from);
  const l = len(v);
  return [from[0] + (v[0] / l) * d, from[1] + (v[1] / l) * d, from[2] + (v[2] / l) * d];
};
const angleDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Deploy `variant` for red robot 1, park blue robot 2 at `enemy`, run until the turret fires. */
async function firstShot(variant: Variant, enemy: Vec3): Promise<{ w: World; turret: World['devices'][number]; target: Vec3; targetVel: Vec3; event: Record<string, unknown> }> {
  const w = await makeArena([spec('A', 'red', loadout({ devices: [variant, null] })), spec('B', 'blue')]);
  place(w, 1, [-29, 0, -6], 0);
  run(w, 1, { 1: { device1: true } });
  const turret = w.devices.find((d) => d.deviceId === variant)!;
  place(w, 1, [-40, 0, -24], 0);
  place(w, 2, [turret.pos[0] + enemy[0], enemy[1], turret.pos[2] + enemy[2]], 180);
  w.drainEvents();
  for (let i = 0; i < 400; i++) {
    const b = w.getRobot(2)!;
    const target = w.moduleBox(b, 'body').center;
    const targetVel: Vec3 = [...b.vel] as Vec3;
    const projBefore = new Set(w.projectiles.map((p) => p.id));
    run(w, 1);
    const events = w.drainEvents();
    const ev = events.find((e) => (e.type === 'shot' || e.type === 'coneShot') && e.weaponId === variant);
    if (ev) return { w, turret, target, targetVel, event: ev as unknown as Record<string, unknown> };
    const p = w.projectiles.find((q) => !projBefore.has(q.id) && q.weaponId === variant);
    const spawned = events.find((e) => e.type === 'projectileSpawned' && e.weaponId === variant);
    if (p && spawned?.type === 'projectileSpawned') {
      // the rocket already flew one step this tick: its launch velocity is the current one
      // with that step's gravity taken back out (projectiles.ts: vel.y -= g dt, then move)
      return { w, turret, target, targetVel, event: { type: 'projectile', from: spawned.pos, vel: [p.vel[0], p.vel[1] + p.gravity * p.age, p.vel[2]] } };
    }
  }
  throw new Error(`${variant} never fired`);
}

describe('turret aim (pure function against the sim)', () => {
  it('Pal: yaw as the sim turns it, muzzle on the sim shot line', async () => {
    const { TURRET_MOUNTS, turretAim } = await load();
    for (const enemy of [[6, 0, 14], [-9, 0, 4], [1, 0, -12]] as Vec3[]) {
      const { turret, target, event } = await firstShot('pal', enemy);
      const aim = turretAim('pal', turret.pos, target);
      const from = event['from'] as Vec3;
      const to = event['to'] as Vec3;
      expect(angleDiff(aim.yaw, turret.yaw)).toBeLessThan(1e-6);
      expect(len(sub(aim.pivot, from))).toBeLessThan(1e-6);
      expect(len(sub(aim.muzzle, along(from, to, TURRET_MOUNTS.pal.muzzle)))).toBeLessThan(0.01);
    }
  });

  it('Torch: the nozzle sits on the sim flame cone axis', async () => {
    const { TURRET_MOUNTS, turretAim } = await load();
    for (const enemy of [[3, 0, 6], [-5, 0, -4]] as Vec3[]) {
      const { turret, target, event } = await firstShot('torch', enemy);
      expect(event['type']).toBe('coneShot');
      const aim = turretAim('torch', turret.pos, target);
      const from = event['from'] as Vec3;
      expect(angleDiff(aim.yaw, turret.yaw)).toBeLessThan(1e-6);
      expect(len(sub(aim.muzzle, along(from, event['to'] as Vec3, TURRET_MOUNTS.torch.muzzle)))).toBeLessThan(0.01);
    }
  });

  it('Lob: the pod points along the launch velocity; its tube mouth is on the rocket path', async () => {
    const { TURRET_MOUNTS, turretAim } = await load();
    for (const enemy of [[8, 0, 18], [-20, 0, 6], [2, 0, -14]] as Vec3[]) {
      const { turret, target, targetVel, event } = await firstShot('lob', enemy);
      expect(event['type']).toBe('projectile');
      const from = event['from'] as Vec3;
      const vel = event['vel'] as Vec3;
      const aim = turretAim('lob', turret.pos, target, targetVel);
      expect(len(sub(aim.pivot, from))).toBeLessThan(1e-6);
      expect(angleDiff(aim.yaw, Math.atan2(vel[0], vel[2]))).toBeLessThan(1e-6);
      const end: Vec3 = [from[0] + vel[0], from[1] + vel[1], from[2] + vel[2]];
      expect(len(sub(aim.muzzle, along(from, end, TURRET_MOUNTS.lob.muzzle)))).toBeLessThan(0.01);
    }
  });

  it('the head stops only at near-vertical shots (Pal: 85° up, 60° down); the muzzle follows the clamped head', async () => {
    const { TURRET_MOUNTS, turretAim } = await load();
    const L = TURRET_MOUNTS.pal.muzzle;
    // a steep shot the sim can take (a robot on a ledge 3 m above the head, 1.5 m out): not clamped
    expect(turretAim('pal', [0, 0, 0], [0, 4.1, 1.5]).pitch).toBeCloseTo(1.1071487, 6);
    const up = turretAim('pal', [0, 0, 0], [0, 30, 1]);
    expect(up.pitch).toBeCloseTo((85 * Math.PI) / 180, 9);
    // straight ahead along +z, raised 85°: muzzle = pivot + L (0, sin 85°, cos 85°)
    expect(len(sub(up.muzzle, [0, 1.1 + L * Math.sin((85 * Math.PI) / 180), L * Math.cos((85 * Math.PI) / 180)]))).toBeLessThan(1e-9);
    const down = turretAim('pal', [0, 5, 0], [2, 0, 0]);
    expect(down.pitch).toBeCloseTo((-60 * Math.PI) / 180, 9);
    expect(down.yaw).toBeCloseTo(Math.PI / 2, 9);
  });
});
