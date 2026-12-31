// Stage 3 S: barrel families, mechanisms and devices in full (§2.5–2.6).

import { describe, expect, it } from 'vitest';
import { getBarrel } from '../src/shared/catalog';
import { getMechanism } from '../src/shared/catalog';
import { resolveWeapon } from '../src/shared/loadout';
import { dirToYawPitch, sub } from '../src/shared/math';
import { applyDamage, applySplash, splashDistance } from '../src/sim/damage';
import type { SimEvent } from '../src/sim/events';
import { radarContacts } from '../src/sim/status';
import { aimOrigin } from '../src/sim/weapons/common';
import { coneFamily, fireCone } from '../src/sim/weapons/cone';
import type { WeaponTickContext } from '../src/sim/weapons/registry';
import type { World } from '../src/sim/World';
import { loadout, makeArena, place, run, spec, wm } from './helpers';

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
const of = <T extends SimEvent['type']>(ev: SimEvent[], t: T): Ev<T>[] => ev.filter((e): e is Ev<T> => e.type === t);

function ctx(w: World, id: number, index: number): WeaponTickContext {
  const r = w.getRobot(id)!;
  return { world: w, robot: r, index, stats: r.weaponStats(index)!, state: r.weapons[index]!, trigger: true, zoom: false, dt: 1 / 60, round: 0 };
}

describe('hitscan families', () => {
  it('pellets: one trigger pull = 5 rays and one round of ammo', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'pepper'), null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { fireL: true } });
    expect(of(w.drainEvents(), 'shot')).toHaveLength(5);
    expect(w.getRobot(1)!.weapons[0]!.ammo).toBe(getBarrel('pepper').ammo - 1);
  });

  it('shots stop at the barrel range', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'rivet'), wm('grip', 'rivet')] })), spec('B', 'blue')]);
    // Rivet range 45: a target 47 m down range is never hit.
    place(w, 1, [-30 - 1.15, 0, -30], 0);
    place(w, 2, [-30, 0, 20], 180);
    run(w, 120, { 1: { fireL: true } });
    const shots = of(w.drainEvents(), 'shot');
    expect(shots.length).toBeGreaterThan(5);
    for (const s of shots) expect(Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1], s.to[2] - s.from[2])).toBeLessThanOrEqual(45.001);
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1);
  });

  it('energy weapons use battery energy and no ammo (Lancet, per-shot cost)', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ body: { shell: 'keg', batteries: ['cell'] }, weapons: [wm('clamp', 'lancet'), null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    expect(a.weaponStats(0)!.maxAmmo).toBe(0);
    run(w, 1, { 1: { fireL: true } });
    expect(a.energy).toBeCloseTo(100 - a.weaponStats(0)!.energyPerShot);
    expect(a.weaponStats(0)!.energyPerShot).toBeGreaterThan(0);
  });
});

describe('mechanism modifiers (§2.6)', () => {
  it('Brute +15% damage (splash too) −10% rate; Twitch +35% rate +30% spread +1 energy; Sling +40% projectile speed −10% rate', () => {
    const plain = resolveWeapon(wm('clamp', 'volley'), 0);
    const brute = resolveWeapon(wm('brute', 'volley'), 0);
    expect(brute.damage).toBeCloseTo(plain.damage * 1.15);
    expect(brute.splashDamage).toBeCloseTo(plain.splashDamage * 1.15);
    expect(brute.rate).toBeCloseTo(plain.rate * 0.9);
    const tw = resolveWeapon(wm('twitch', 'rivet'), 0);
    expect(tw.rate).toBeCloseTo(4 * 1.35);
    expect(tw.spreadDeg).toBeCloseTo(getBarrel('rivet').spreadDeg * 1.3);
    expect(tw.energyPerShot).toBe(1);
    const sl = resolveWeapon(wm('sling', 'haymaker'), 0);
    expect(sl.projectileSpeed).toBeCloseTo(32 * 1.4);
    expect(sl.rate).toBeCloseTo(0.5 * 0.9);
    expect(getMechanism('grip').mods).toEqual({});
  });
});

describe('projectiles and AoE', () => {
  it('a projectile must be led: it flies at its speed and misses a target that moved away', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'needle'), null] })), spec('B', 'blue')]);
    place(w, 1, [-30 - 1.15, 0, -20], 0);
    place(w, 2, [-30, 0, 10], 180);
    run(w, 1, { 1: { fireL: true } });
    const p = w.projectiles[0]!;
    expect(Math.hypot(...p.vel)).toBeCloseTo(60);
    place(w, 2, [-24, 0, 10], 180); // stepped aside before the needle arrives (~0.5 s)
    run(w, 60);
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1);
  });

  it('an AoE shell that misses into open air fizzles (no splash); hitting a surface splashes', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'fizz'), null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { fireL: true, aimPitch: 1.0 } }); // up into the sky
    run(w, 200);
    let ev = w.drainEvents();
    expect(of(ev, 'projectileExpired')).toHaveLength(1);
    expect(of(ev, 'explosion')).toHaveLength(0);
    // Shoot the floor 2 m in front of an enemy: no direct hit, splash still reaches it.
    // (All guns converge on the crosshair point, §2.4: put the crosshair on that floor spot.)
    place(w, 2, [-27.85, 0, 2], 180);
    place(w, 1, [-29, 0, -6], 0);
    const yp = dirToYawPitch(sub([-27.85, 0, -0.2], aimOrigin(w, w.getRobot(1)!)));
    run(w, 70, { 1: { aimYaw: yp.yaw, aimPitch: yp.pitch } });
    w.drainEvents();
    run(w, 1, { 1: { fireL: true, aimYaw: yp.yaw, aimPitch: yp.pitch } });
    run(w, 40);
    ev = w.drainEvents();
    expect(of(ev, 'explosion').length).toBe(1);
    const dmg = of(ev, 'damage').filter((d) => d.targetId === 2);
    expect(dmg.length).toBeGreaterThan(0);
    expect(dmg.every((d) => d.splash)).toBe(true);
  });

  it('splash falls off linearly with distance and is blocked by cover', async () => {
    const w = await makeArena();
    place(w, 2, [-29, 0, 0], 0);
    const b = w.getRobot(2)!;
    const body = w.moduleBox(b, 'body');
    const edgeZ = body.center[2] + body.half[2];
    // Falloff by distance to the module centre (splashDistance).
    const blast: [number, number, number] = [body.center[0], body.center[1], edgeZ + 1];
    applySplash(w, blast, 4, 100, { robotId: 1, weaponId: 't' });
    const d = edgeZ + 1 - body.center[2];
    expect(b.modules.body.max - b.modules.body.hp).toBeCloseTo(100 * (1 - d / 4), 3);
    expect(splashDistance([body.center[0], body.center[1], body.center[2] + 0.1], body.center, body.half, body.yaw)).toBe(0);
    // Crate box (-20, 1, -7) between blast and target.
    place(w, 2, [-20, 0, -10], 0);
    applySplash(w, [-20, 1, -5.5], 4.5, 100, { robotId: 1, weaponId: 't' });
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1);
  });

  it('Volley: 4 rockets per shot, each with its own splash', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ body: { shell: 'keg', batteries: ['cell'] }, weapons: [wm('clamp', 'volley'), null] })), spec('B', 'blue', loadout({ chassis: { frame: 'bulwark', engine: 'stocker' }, body: { shell: 'vault', batteries: ['cell'] } }))]);
    // a big (heavy-class) target so all four rockets land (hitbox size follows the class since Stage 5)
    place(w, 1, [-30, 0, -6], 0);
    place(w, 2, [-30, 0, 4], 180);
    const c = w.moduleBox(w.getRobot(2)!, 'body').center;
    const yp = dirToYawPitch(sub(c, aimOrigin(w, w.getRobot(1)!)));
    run(w, 1, { 1: { fireL: true, aimYaw: yp.yaw, aimPitch: yp.pitch } });
    expect(w.projectiles).toHaveLength(4);
    run(w, 40);
    const ev = w.drainEvents();
    expect(of(ev, 'explosion').filter((e) => e.weaponId === 'volley')).toHaveLength(4);
    expect(of(ev, 'damage').some((d) => d.targetId === 2 && !d.splash && Math.abs(d.amount - getBarrel('volley').damage) < 1e-6)).toBe(true);
  });
});

describe('cone weapons (§2.5)', () => {
  it('a mechanism spread modifier widens or narrows the cone and never drops damage (issue #140)', async () => {
    // Twitch +30% spread: the Spritz's 14° cone becomes 18.2°; Steady -40%: 8.4°
    expect(resolveWeapon(wm('twitch', 'spritz'), 0).coneHalfAngleDeg).toBeCloseTo(14 * 1.3);
    expect(resolveWeapon(wm('steady', 'spritz'), 0).coneHalfAngleDeg).toBeCloseTo(14 * 0.6);
    const landedWith = async (seed: number): Promise<{ landed: number; fired: number }> => {
      const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('twitch', 'spritz'), null] })), spec('B', 'blue')], seed);
      place(w, 1, [-29, 0, -6], 0);
      place(w, 2, [-29, 0, 1], 180);
      let landed = 0;
      let fired = 0;
      for (let i = 0; i < 30; i++) {
        const b = w.getRobot(2)!;
        for (const m of Object.values(b.modules)) m.hp = m.max; // keep every module alive
        fired += ctx(w, 1, 0).stats.damage;
        coneFamily.fire(ctx(w, 1, 0));
        landed += of(w.drainEvents(), 'damage').filter((e) => e.targetId === 2).reduce((a, e) => a + e.amount, 0);
      }
      return { landed, fired };
    };
    const a = await landedWith(3);
    const b = await landedWith(99);
    // every share lands, whatever the match seed: no dice roll left
    expect(a.landed / a.fired).toBeCloseTo(1, 6);
    expect(b.landed).toBeCloseTo(a.landed, 6);
  });

  it('a buried enemy mine counts as one module and is cleared by a cone', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'spritz'), null] })), spec('B', 'blue', loadout({ devices: ['mine', null] }))]);
    place(w, 2, [-29, 0, 2], 0);
    run(w, 1, { 2: { device1: true } });
    place(w, 2, [20, 0, 20], 0);
    run(w, 100);
    const mine = w.devices[0]!;
    expect(mine.data['buried']).toBe(true);
    expect(w.drainEvents().some((e) => e.type === 'mineArmed' && e.entityId === mine.id)).toBe(true);
    place(w, 1, [-29, 0, -6], 0);
    const hp0 = mine.hp;
    coneFamily.fire({ ...ctx(w, 1, 0) });
    // The mine sits low; aim the cone down at it.
    fireCone({ world: w, robot: w.getRobot(1)!, weapon: 0 }, [-29, 1.5, -5], [0, -0.17, 0.985], 12, 14, 29, 'spritz');
    expect(hp0 - mine.hp).toBeGreaterThanOrEqual(29);
  });
});

describe('Bulkhead rules', () => {
  it('takes direct hits but no splash, and shelters robots behind it from enemy splash and cones', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['bulkhead', null] })), spec('B', 'red'), spec('C', 'blue', loadout({ weapons: [wm('grip', 'spritz'), null] }))]);
    place(w, 1, [-29, 0, -6], 0); // wall at z = -2
    run(w, 1, { 1: { device1: true } });
    const wall = w.devices.find((d) => d.deviceId === 'bulkhead')!;
    expect(wall).toBeDefined();
    place(w, 1, [-40, 0, -20], 0);
    place(w, 2, [-29, 0, -4.5], 0); // red ally right behind the wall
    place(w, 3, [-29, 0, 3], 180); // blue enemy in front
    applySplash(w, [-29, 1, -1.5], 4, 100, { robotId: 3, weaponId: 't' });
    expect(wall.hp).toBe(wall.maxHp);
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1);
    coneFamily.fire(ctx(w, 3, 0));
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1); // cone stopped by the shield
    expect(wall.maxHp - wall.hp).toBeCloseTo(getBarrel('spritz').damage); // shield = one module, full share
    const ev = w.drainEvents();
    expect(of(ev, 'deviceDamaged').some((e) => e.entityId === wall.id)).toBe(true);
  });

  it('cannot be raised on top of an enemy robot', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['bulkhead', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [-28, 0, -2], 180);
    run(w, 1, { 1: { device1: true } });
    expect(w.devices).toHaveLength(0);
  });
});

describe('turrets', () => {
  it('Pal over-penetrates: a robot behind the first one is hit at half damage', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', null] })), spec('B', 'blue'), spec('C', 'blue')]);
    place(w, 1, [-29, 0, -6], 0); // turret at (-29, 0, -3.8)
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-45, 0, -25], 0);
    place(w, 2, [-29, 0, 6], 180);
    place(w, 3, [-29, 0, 10], 180);
    run(w, 120 + 30);
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'turretActivated')).toBe(true);
    const d2 = of(ev, 'damage').filter((d) => d.targetId === 2).reduce((a, d) => a + d.amount, 0);
    const d3 = of(ev, 'damage').filter((d) => d.targetId === 3).reduce((a, d) => a + d.amount, 0);
    expect(d2).toBeGreaterThan(0);
    expect(d3).toBeGreaterThan(0);
    expect(d3 / d2).toBeGreaterThan(0.3);
    expect(d3 / d2).toBeLessThan(0.7);
  });

  it('Torch keeps burning whoever triggered it, and hits anyone else in its cone', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['torch', null] })), spec('B', 'blue'), spec('C', 'blue')]);
    place(w, 1, [-29, 0, -6], 0); // turret at (-29, 0, -3.8), range 10
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-45, 0, -25], 0);
    place(w, 2, [-29, 0, 4], 180); // B in range first (7.8 m)
    place(w, 3, [-5, 0, 20], 180);
    run(w, 130);
    const torch = w.devices[0]!;
    expect(torch.data['target']).toBe(2);
    place(w, 3, [-26, 0, -3.5], 180); // C now closer (3 m), off to the side
    run(w, 30);
    expect(torch.data['target']).toBe(2); // still on B
    // Move C into B's cone line: both burn.
    place(w, 3, [-29, 0, 1], 180);
    w.drainEvents();
    run(w, 30);
    const ev = w.drainEvents();
    expect(of(ev, 'damage').some((d) => d.targetId === 2 && d.weaponId === 'torch')).toBe(true);
    expect(of(ev, 'damage').some((d) => d.targetId === 3 && d.weaponId === 'torch')).toBe(true);
    expect(of(ev, 'coneShot').every((c) => c.weaponId === 'torch' && c.weapon === null)).toBe(true);
  });

  it('Lob fires arcing single rockets with splash, but never at targets at its owner’s feet', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['lob', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { device1: true } });
    // Enemy right next to the owner (inside the blast radius + margin): no rocket.
    place(w, 1, [-35, 0, 10], 0);
    place(w, 2, [-35, 0, 12.5], 180);
    run(w, 60 * 4);
    expect(w.projectiles).toHaveLength(0);
    expect(w.drainEvents().some((e) => e.type === 'projectileSpawned')).toBe(false);
    // Enemy far away: an arcing rocket.
    place(w, 1, [-45, 0, -25], 0);
    place(w, 2, [-29, 0, 25], 180);
    let apex = -Infinity;
    for (let i = 0; i < 60 * 3; i++) {
      run(w, 1);
      for (const p of w.projectiles) apex = Math.max(apex, p.pos[1]);
    }
    const ev = w.drainEvents();
    expect(of(ev, 'projectileSpawned').filter((e) => e.weaponId === 'lob').length).toBeGreaterThanOrEqual(1);
    expect(apex).toBeGreaterThan(6); // arcs well above the straight line (≈1.7 m)
    expect(of(ev, 'explosion').some((e) => e.weaponId === 'lob')).toBe(true);
    expect(w.getRobot(2)!.durabilityFraction()).toBeLessThan(1);
  });

  it('turrets ignore a veiled enemy beyond 8 m; firing ends the veil', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', null] })), spec('B', 'blue', loadout({ devices: ['veil', null] }))]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-45, 0, -25], 0);
    place(w, 2, [-29, 0, 12], 180);
    run(w, 1, { 2: { device1: true } });
    const b = w.getRobot(2)!;
    expect(b.effects.veil).toBeGreaterThan(7.9);
    expect(w.drainEvents().some((e) => e.type === 'statusApplied' && e.kind === 'veil')).toBe(true);
    run(w, 150);
    expect(b.durabilityFraction()).toBe(1);
    run(w, 1, { 2: { fireL: true } });
    expect(b.effects.veil).toBe(0);
    expect(w.drainEvents().some((e) => e.type === 'veilEnded' && e.reason === 'fired')).toBe(true);
    run(w, 30);
    expect(b.durabilityFraction()).toBeLessThan(1);
  });

  it('owner destroyed → turrets and walls deactivate too', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', 'bulkhead'] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-35, 0, -6], 0);
    run(w, 1, { 1: { device2: true } });
    expect(w.devices).toHaveLength(2);
    applyDamage(w, w.getRobot(1)!, 'body', 9999, { robotId: 2, weaponId: 't' });
    expect(w.devices).toHaveLength(0);
  });
});

describe('Ping radar', () => {
  it('shows every robot (with height difference) only while active; nearby enemies always', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['ping', null] })), spec('B', 'red'), spec('C', 'blue'), spec('D', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [-40, 0, 0], 0);
    place(w, 3, [30, 0, 20], 0);
    place(w, 4, [-29, 0, 4], 0); // 10 m away: always on radar
    const a = w.getRobot(1)!;
    const ids = () => radarContacts(w, a).map((c) => `${c.id}:${c.relation}`).sort();
    expect(ids()).toEqual(['1:self', '2:ally', '4:enemy']);
    run(w, 1, { 1: { device1: true } });
    expect(ids()).toEqual(['1:self', '2:ally', '3:enemy', '4:enemy']);
    expect(w.drainEvents().some((e) => e.type === 'statusApplied' && e.kind === 'ping' && e.duration === 6)).toBe(true);
    run(w, 6 * 60 + 2);
    expect(ids()).toEqual(['1:self', '2:ally', '4:enemy']);
  });
});

describe('mine status effects', () => {
  it('drain and tar emit statusApplied for the HUD', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['tarmine', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, 0], 0);
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-40, 0, -20], 0);
    run(w, 100);
    place(w, 2, [-29, 0, 1.5], 180);
    run(w, 2);
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'statusApplied' && e.kind === 'tar' && e.robotId === 2 && e.duration === 5)).toBe(true);
    expect(w.getRobot(2)!.effects.slowMult).toBe(0.5);
  });
});
