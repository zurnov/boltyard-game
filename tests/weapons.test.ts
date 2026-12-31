import { describe, expect, it } from 'vitest';
import { getBarrel } from '../src/shared/catalog';
import { ENERGY_REGEN_DELAY, SPRINT_ENERGY_PER_SEC } from '../src/shared/constants';
import { deg2rad, dirToYawPitch, normalize, sub } from '../src/shared/math';
import type { ModuleSlot } from '../src/shared/types';
import { applyDamage } from '../src/sim/damage';
import type { SimEvent } from '../src/sim/events';
import { coneFamily } from '../src/sim/weapons/cone';
import { aimOrigin, aimPoint, convergeRef, sideFireState, fireRay, firePenetratingRay, MAX_CONVERGE_DEG, muzzlePos, shotDir, weaponAimAngles } from '../src/sim/weapons/common';
import type { WeaponTickContext } from '../src/sim/weapons/registry';
import type { World } from '../src/sim/World';
import { fourArm, loadout, makeArena, place, run, spec, wm } from './helpers';

const shotsOf = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'shot' }> => e.type === 'shot');

function ctx(w: World, id: number, index: number): WeaponTickContext {
  const r = w.getRobot(id)!;
  return { world: w, robot: r, index, stats: r.weaponStats(index)!, state: r.weapons[index]!, trigger: true, zoom: false, dt: 1 / 60, round: 0 };
}

describe('per-side firing and toggles (§2.3–2.4)', () => {
  it('left mouse fires the even (left) slots, right mouse the odd (right) slots', async () => {
    const w = await makeArena([spec('A', 'red', fourArm()), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [20, 0, 20], 0);
    run(w, 30, { 1: { fireL: true } });
    const left = new Set(shotsOf(w.drainEvents()).map((e) => e.weapon));
    expect([...left].sort()).toEqual([0, 2]);
    run(w, 30, { 1: { fireR: true } });
    const right = new Set(shotsOf(w.drainEvents()).map((e) => e.weapon));
    expect([...right].sort()).toEqual([1, 3]);
  });

  it('keys 1–4 switch individual weapons off and on (edge-triggered)', async () => {
    const w = await makeArena([spec('A', 'red', fourArm()), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    run(w, 1, { 1: { weaponToggle: 1 } });
    run(w, 5, { 1: { weaponToggle: 1 } }); // held / repeated value: no further toggles
    expect(a.weapons[0]!.enabled).toBe(false);
    w.drainEvents();
    run(w, 30, { 1: { fireL: true } });
    expect([...new Set(shotsOf(w.drainEvents()).map((e) => e.weapon))]).toEqual([2]);
    run(w, 1, { 1: { weaponToggle: 0 } });
    run(w, 1, { 1: { weaponToggle: 1 } });
    expect(a.weapons[0]!.enabled).toBe(true);
    expect(w.drainEvents().some((e) => e.type === 'weaponToggled' && e.weapon === 0 && e.enabled)).toBe(true);
  });
});

describe('ammo (§2.3)', () => {
  it('depletes one round per shot; an empty weapon cannot fire; no reload', async () => {
    const w = await makeArena([spec('A', 'red', loadout(), { ammo: [3, null] }), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    expect(a.weapons[0]!.ammo).toBe(3);
    expect(a.weapons[1]!.ammo).toBe(480);
    run(w, 60, { 1: { fireL: true } });
    const ev = w.drainEvents();
    expect(shotsOf(ev).filter((e) => e.weapon === 0)).toHaveLength(3);
    expect(ev.some((e) => e.type === 'outOfAmmo' && e.weapon === 0)).toBe(true);
    expect(a.weapons[0]!.ammo).toBe(0);
    run(w, 600, { 1: { fireL: true } });
    expect(shotsOf(w.drainEvents())).toHaveLength(0);
    expect(a.weapons[0]!.ammo).toBe(0);
  });

  it('an Ammo pick-up adds 50% of max ammo to every weapon', async () => {
    const w = await makeArena([spec('A', 'red', loadout(), { ammo: [0, 400] }), spec('B', 'blue')]);
    const spot = w.pickups[2]!;
    spot.kind = 'ammo';
    place(w, 1, [spot.pos[0], 0, spot.pos[2] + 3], 180);
    run(w, 1);
    const a = w.getRobot(1)!;
    expect(spot.kind).toBe('ammo'); // not reached yet
    place(w, 1, [spot.pos[0], 0, spot.pos[2]], 180);
    a.weapons[0]!.ammo = 0;
    a.weapons[1]!.ammo = 400;
    run(w, 1);
    expect(a.weapons[0]!.ammo).toBe(240);
    expect(a.weapons[1]!.ammo).toBe(480);
    expect(spot.kind).toBeNull();
    expect(w.drainEvents().some((e) => e.type === 'pickupTaken' && e.kind === 'ammo' && e.robotId === 1)).toBe(true);
  });
});

describe('energy (§2.3)', () => {
  it('energy weapons spend energy; regen waits 2 s after the last shot', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'zapper'), wm('grip', 'rivet')] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    expect(a.energy).toBe(100);
    const per = a.weaponStats(0)!.energyPerShot;
    run(w, 60, { 1: { fireL: true } }); // 3 shots/s
    expect(a.energy).toBeCloseTo(100 - 3 * per, 5);
    run(w, 30);
    run(w, 1, { 1: { fireL: true } }); // one more shot restarts the delay
    const e0 = a.energy;
    expect(e0).toBeCloseTo(100 - 4 * per, 5);
    run(w, Math.round(60 * (ENERGY_REGEN_DELAY - 0.1)));
    expect(a.energy).toBeCloseTo(e0, 5);
    run(w, 30);
    expect(a.energy).toBeGreaterThan(e0);
    expect(a.energy).toBeLessThan(e0 + 8 * 0.6);
  });

  it('firing an ammo weapon also resets the regen delay; Twitch costs +1 energy per shot', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('twitch', 'rivet'), wm('grip', 'rivet')] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    a.energy = 50;
    run(w, 60, { 1: { fireR: true } }); // plain rivet: no energy cost, but blocks regen
    expect(a.energy).toBe(50);
    run(w, 60, { 1: { fireL: true } }); // twitch rivet: 5.4 shots/s × 1 energy
    expect(a.energy).toBeLessThan(50 - 4);
    expect(a.weapons[0]!.shotsFired).toBeGreaterThanOrEqual(5);
  });

  it('an energy weapon stops when the battery is empty', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'zapper'), null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    const per = a.weaponStats(0)!.energyPerShot;
    a.energy = per * 1.5;
    run(w, 120, { 1: { fireL: true } });
    expect(shotsOf(w.drainEvents())).toHaveLength(1);
    expect(a.energy).toBeCloseTo(per * 0.5);
  });

  it('sprint drains 12/s, is +35% speed, and pauses regen', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue')]);
    place(w, 1, [-44, 0, 0], 90);
    const a = w.getRobot(1)!;
    run(w, 60, { 1: { moveY: 1 } });
    const walk = Math.hypot(a.vel[0], a.vel[2]);
    expect(walk).toBeCloseTo(a.stats.topSpeed, 1);
    a.energy = 60;
    a.sinceEnergyUse = 99;
    run(w, 60, { 1: { moveY: 1, sprint: true } });
    expect(a.energy).toBeCloseTo(60 - SPRINT_ENERGY_PER_SEC, 1);
    expect(Math.hypot(a.vel[0], a.vel[2])).toBeCloseTo(walk * 1.35, 1);
  });
});

describe('hitscan rays hit the module they strike', () => {
  for (const slot of ['head', 'body', 'chassis', 'weapon0', 'weapon1'] as ModuleSlot[]) {
    it(`a ray at the ${slot} damages the ${slot}`, async () => {
      const w = await makeArena();
      place(w, 1, [-29, 0, -6], 0);
      place(w, 2, [-29, 0, 6], 180);
      const b = w.getRobot(2)!;
      const c = ctx(w, 1, 0);
      const to = w.moduleBox(b, slot).center;
      const res = fireRay(c, normalize(sub(to, muzzlePos(c.robot, 0))), 60, 10);
      expect(res.hit?.tag).toMatchObject({ kind: 'part', robotId: 2, slot });
      expect(b.modules[slot].hp).toBe(b.modules[slot].max - 10);
    });
  }

  it('walls block normal shots', async () => {
    const w = await makeArena();
    place(w, 1, [-21.15, 0, -12], 0); // weapon0 muzzle lines up with the crate at (-20, 1, -7)
    place(w, 2, [-20, 0, -2], 180);
    const res = fireRay(ctx(w, 1, 0), [0, 0, 1], 60, 10);
    expect(res.hit?.tag.kind).toBe('map');
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1);
  });
});

describe('penetration (§2.5)', () => {
  it('passes through map geometry, damage halves per obstacle', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('clamp', 'piercer'), null] }) ), spec('B', 'blue')]);
    place(w, 1, [-21.15, 0, -12], 0);
    place(w, 2, [-20, 0, -2], 180);
    const res = firePenetratingRay(ctx(w, 1, 0), [0, 0, 1], 70, 12);
    expect(res.obstacles).toBe(1);
    expect(res.hit?.tag).toMatchObject({ kind: 'part', robotId: 2 });
    const dmg = w.drainEvents().filter((e) => e.type === 'damage');
    expect(dmg).toHaveLength(1);
    expect(dmg[0]!.type === 'damage' && dmg[0]!.amount).toBeCloseTo(6);
  });

  it('with no obstacle it does full damage', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('clamp', 'piercer'), null] })), spec('B', 'blue')]);
    place(w, 1, [-30.15, 0, -6], 0);
    place(w, 2, [-29, 0, 6], 180);
    const res = firePenetratingRay(ctx(w, 1, 0), [0, 0, 1], 70, 12);
    expect(res.obstacles).toBe(0);
    const d = w.drainEvents().find((e) => e.type === 'damage');
    expect(d && d.type === 'damage' && d.amount).toBe(12);
  });
});

describe('cone weapons (§2.5)', () => {
  const dmgOn = (w: World, id: number) => w.drainEvents().filter((e): e is Extract<SimEvent, { type: 'damage' }> => e.type === 'damage' && e.targetId === id);
  const sum = (ev: Extract<SimEvent, { type: 'damage' }>[]) => ev.reduce((a, e) => a + e.amount, 0);
  /** Robot 1 aims its crosshair at the centre of robot 2's module `slot`. */
  const aimAt = (w: World, slot: ModuleSlot) => {
    const a = w.getRobot(1)!;
    const { yaw, pitch } = dirToYawPitch(sub(w.moduleBox(w.getRobot(2)!, slot).center, aimOrigin(w, a)));
    a.aimYaw = yaw;
    a.aimPitch = pitch;
  };

  it('every enemy in the cone takes the full tick damage, divided over the modules it reaches', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'spritz'), null] })), spec('B', 'blue'), spec('C', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [-29, 0, 1], 180);
    place(w, 3, [-27, 0, 3], 180);
    coneFamily.fire(ctx(w, 1, 0));
    const dmg = w.drainEvents().filter((e): e is Extract<SimEvent, { type: 'damage' }> => e.type === 'damage');
    for (const id of [2, 3]) {
      const on = dmg.filter((e) => e.targetId === id);
      expect(on.length).toBeGreaterThan(0); // every enemy in the cone
      expect(sum(on)).toBeCloseTo(getBarrel('spritz').damage); // the whole tick, split
      expect(new Set(on.map((e) => e.slot)).size).toBe(on.length); // one share per module
    }
  });

  it('up close the flame lands on what it is pointed at; at the end of its range it spreads over the robot', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'furnace'), null] })), spec('B', 'blue')]);
    const shares = (dist: number) => {
      place(w, 1, [-29, 0, -12], 0);
      place(w, 2, [-29, 0, -12 + dist], 180);
      aimAt(w, 'body');
      w.drainEvents();
      coneFamily.fire(ctx(w, 1, 0));
      const on = dmgOn(w, 2);
      expect(sum(on)).toBeCloseTo(getBarrel('furnace').damage);
      return on.map((e) => e.amount / getBarrel('furnace').damage).sort((x, y) => y - x);
    };
    const near = shares(5);
    const far = shares(12.5);
    expect(near[0]).toBeGreaterThan(0.6); // most of it on one module
    expect(near.length).toBeLessThan(5);
    expect(far).toHaveLength(5); // chassis, body, head, 2 weapons all burn
    expect(far[0]).toBeLessThan(0.5);
  });

  it('destroyed modules take no share: the flame goes on to what is behind them, at full damage', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'spritz'), null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [-29, 0, 1], 180);
    const b = w.getRobot(2)!;
    applyDamage(w, b, 'head', 9999, { robotId: 1, weaponId: 't' });
    applyDamage(w, b, 'weapon1', 9999, { robotId: 1, weaponId: 't' });
    w.drainEvents();
    coneFamily.fire(ctx(w, 1, 0));
    const onB = dmgOn(w, 2);
    expect(onB.length).toBeGreaterThan(0);
    expect(onB.every((e) => e.slot !== 'head' && e.slot !== 'weapon1')).toBe(true);
    expect(sum(onB)).toBeCloseTo(getBarrel('spritz').damage); // no 50% pass-through loss
  });

  it('the drawn flame ends at the first wall in its way, not through it', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'furnace'), null] })), spec('B', 'blue')]);
    // The 2 m crate centred at (-20, 1, -7); robot A 6 m short of it, facing it (+X).
    place(w, 1, [-27, 0, -5.9], 90); // its left gun at z ≈ -7.05, level with the crate
    place(w, 2, [20, 0, 20], 0);
    const a = w.getRobot(1)!;
    a.aimPitch = -0.2;
    run(w, 1, { 1: { fireL: true, aimYaw: a.aimYaw, aimPitch: -0.2 } });
    const cone = w.drainEvents().find((e): e is Extract<SimEvent, { type: 'coneShot' }> => e.type === 'coneShot');
    expect(cone).toBeTruthy();
    const len = Math.hypot(cone!.to[0] - cone!.from[0], cone!.to[1] - cone!.from[1], cone!.to[2] - cone!.from[2]);
    expect(len).toBeLessThan(getBarrel('furnace').range - 3);
    expect(cone!.to[0]).toBeLessThanOrEqual(-20.99); // stops at the crate's near face (x = -21)
    expect(a.weapons[0]!.beamEnd![0]).toBeLessThanOrEqual(-20.99);
  });

  it('a deployed device in the cone counts as a single module', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'spritz'), null] })), spec('B', 'blue', loadout({ devices: ['pal', null] }))]);
    place(w, 2, [-29, 0, 2], 180);
    run(w, 1, { 2: { device1: true } });
    place(w, 2, [20, 0, 20], 180);
    place(w, 1, [-29, 0, -12], 0);
    const turret = w.devices[0]!;
    const hp0 = turret.hp;
    coneFamily.fire(ctx(w, 1, 0));
    expect(hp0 - turret.hp).toBeCloseTo(getBarrel('spritz').damage);
  });
});

describe('projectiles', () => {
  it('an aoe shell travels, hits directly and splashes', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'fizz'), null] })), spec('B', 'blue')]);
    place(w, 1, [-30.15, 0, -8], 0);
    place(w, 2, [-29, 0, 6], 180);
    // the aim line starts at P0 above the robot (§2.4): put the crosshair on the target
    const yp = dirToYawPitch(sub(w.moduleBox(w.getRobot(2)!, 'body').center, aimOrigin(w, w.getRobot(1)!)));
    run(w, 1, { 1: { fireL: true, aimYaw: yp.yaw, aimPitch: yp.pitch } });
    expect(w.projectiles).toHaveLength(1);
    run(w, 40);
    expect(w.projectiles).toHaveLength(0);
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'explosion')).toBe(true);
    const dmg = ev.filter((e) => e.type === 'damage');
    expect(dmg.some((e) => e.type === 'damage' && !e.splash && e.amount === getBarrel('fizz').damage)).toBe(true);
    expect(dmg.some((e) => e.type === 'damage' && e.splash)).toBe(true);
  });

  it('Volley fires 4 rockets per shot for one round of ammo; Sling speeds projectiles up', async () => {
    const w = await makeArena([
      spec('A', 'red', loadout({ body: { shell: 'keg', batteries: ['cell'] }, weapons: [wm('clamp', 'volley'), null] })),
      spec('B', 'blue', loadout({ body: { shell: 'vault', batteries: ['cell'] }, weapons: [wm('sling', 'haymaker'), wm('yoke', 'haymaker')] })),
    ]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [20, 0, 0], 180);
    run(w, 1, { 1: { fireL: true }, 2: { fireL: true, fireR: true } });
    expect(w.getRobot(1)!.weapons[0]!.ammo).toBe(getBarrel('volley').ammo - 1);
    const mine = w.projectiles.filter((p) => p.ownerId === 1);
    expect(mine).toHaveLength(4);
    const speeds = w.projectiles.filter((p) => p.ownerId === 2).map((p) => Math.hypot(...p.vel)).sort((a, b) => a - b);
    expect(speeds[0]).toBeCloseTo(32);
    expect(speeds[1]).toBeCloseTo(32 * 1.4);
  });
});

describe('one crosshair: every gun converges on the crosshair point (§2.4)', () => {
  const precise = loadout({ weapons: [wm('grip', 'dartline'), wm('grip', 'dartline')] });
  const aimAt = (w: World, id: number, p: [number, number, number]) => {
    const r = w.getRobot(id)!;
    const yp = dirToYawPitch(sub(p, aimOrigin(w, r)));
    return { aimYaw: yp.yaw, aimPitch: yp.pitch };
  };

  for (const d of [10, 30, 60]) {
    it(`both side guns hit the aimed robot at ${d} m, their shots ending together`, async () => {
      const w = await makeArena([spec('A', 'red', precise), spec('C', 'blue')]);
      place(w, 1, [-30, 0, -30], 0);
      place(w, 2, [-30, 0, -30 + d], 180);
      const c = w.moduleBox(w.getRobot(2)!, 'body').center;
      run(w, 20, { 1: aimAt(w, 1, c) }); // let the upper body settle on the aim
      w.drainEvents();
      run(w, 1, { 1: { ...aimAt(w, 1, c), fireL: true, fireR: true } });
      const shots = shotsOf(w.drainEvents()).filter((e) => e.robotId === 1);
      expect(shots).toHaveLength(2);
      expect(Math.hypot(shots[0]!.to[0] - shots[1]!.to[0], shots[0]!.to[2] - shots[1]!.to[2])).toBeLessThan(0.9);
      // Both rounds hit robot C (spread 0.4°).
      expect(w.getRobot(2)!.durabilityFraction()).toBeLessThan(1);
      expect(shots.every((e) => Math.abs(e.to[2] - c[2]) < 1.6)).toBe(true);
      // Render hook: the left arm (weapon 0, robot's left = +X local) turns right, the right arm left.
      const a0 = weaponAimAngles(w, w.getRobot(1)!, 0);
      const a1 = weaponAimAngles(w, w.getRobot(1)!, 1);
      expect(Math.sign(a0.yaw)).toBe(-Math.sign(a1.yaw));
      expect(Math.abs(a0.yaw)).toBeGreaterThan(0.5 * Math.atan2(1.0, d));
      expect(Math.abs(a0.yaw)).toBeLessThan(deg2rad(MAX_CONVERGE_DEG) + 1e-6);
    });
  }

  it('aims at the sky point when the crosshair ray hits nothing (guns nearly parallel)', async () => {
    const w = await makeArena([spec('A', 'red', precise), spec('C', 'blue')]);
    const r = w.getRobot(1)!;
    place(w, 1, [-30, 0, -30], 0);
    run(w, 20, { 1: { aimYaw: 0, aimPitch: 0.6 } });
    expect(aimPoint(w, r)[1]).toBeGreaterThan(100);
    const a = shotDir(w, r, 0);
    const b = shotDir(w, r, 1);
    const ang = Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
    expect(ang).toBeGreaterThan(0);
    expect(ang).toBeLessThan(deg2rad(1.5));
  });

  it('a wall right in front: convergence is clamped, guns never cross wildly, rounds hit the wall', async () => {
    const w = await makeArena([spec('A', 'red', precise), spec('C', 'blue')]);
    place(w, 1, [-30, 0, 32.2], 0); // arena wall at z = 35, just ahead of the muzzles
    run(w, 20, { 1: { aimYaw: 0, aimPitch: 0 } });
    const r = w.getRobot(1)!;
    // the limit is measured from the body's facing pitched at the crosshair point (§2.4)
    const g = convergeRef(w, r);
    for (const i of [0, 1]) {
      const d = shotDir(w, r, i);
      const ang = Math.acos(Math.min(1, d[0] * g[0] + d[1] * g[1] + d[2] * g[2]));
      expect(ang).toBeLessThanOrEqual(deg2rad(MAX_CONVERGE_DEG) + 1e-6);
      expect(d[2] / Math.hypot(d[0], d[2])).toBeGreaterThan(0.9); // still forward
    }
    // the clamped side guns miss the crosshair point: the HUD gets where they really land
    for (const side of ['L', 'R'] as const) expect(sideFireState(w, r, side)?.impact).not.toBeNull();
    w.drainEvents();
    run(w, 1, { 1: { aimYaw: 0, aimPitch: 0, fireL: true, fireR: true } });
    const shots = shotsOf(w.drainEvents()).filter((e) => e.robotId === 1);
    expect(shots).toHaveLength(2);
    // left gun stays on the left, right gun on the right: no crossing before the wall
    const [lShot, rShot] = [shots.find((e) => e.weapon === 0)!, shots.find((e) => e.weapon === 1)!];
    expect(lShot.to[0]).toBeGreaterThan(rShot.to[0]);
    expect(shots.every((e) => e.to[2] < 35.5)).toBe(true);
  });

  it('a side gun whose line to the crosshair point is blocked by cover hits that cover', async () => {
    // Crate box at (-20, 1, -7), 2 m tall. Put A so its left gun's line passes through the
    // crate while the crosshair ray (from the aim origin P0) clears it.
    const w = await makeArena([spec('A', 'red', precise), spec('C', 'blue')]);
    place(w, 2, [-20 + 1.6, 0, 10], 180);
    place(w, 1, [-20 + 1.6 - 1.1, 0, -11], 0);
    const c = w.moduleBox(w.getRobot(2)!, 'body').center;
    run(w, 20, { 1: aimAt(w, 1, c) });
    w.drainEvents();
    run(w, 1, { 1: { ...aimAt(w, 1, c), fireL: true, fireR: true } });
    const shots = shotsOf(w.drainEvents()).filter((e) => e.robotId === 1);
    const ends = shots.map((e) => e.to[2]).sort((a, b) => a - b);
    expect(ends[0]).toBeLessThan(-5); // one round stopped at the crate
    expect(ends[1]).toBeGreaterThan(5); // the other reached the target line
  });
});
