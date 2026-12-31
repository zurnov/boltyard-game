import { describe, expect, it } from 'vitest';
import { DURABILITY_SCALE } from '../src/shared/constants';
import { getDevice } from '../src/shared/catalog';
import { applyDamage } from '../src/sim/damage';
import { shotMask } from '../src/sim/physics';
import { useDevice } from '../src/sim/devices';
import { loadout, makeArena, place, run, spec } from './helpers';

describe('devices on energy + cooldown (§2.6)', () => {
  it('cost energy, start a cooldown, and fail without enough energy', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['ping', 'mine'] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    run(w, 1, { 1: { device1: true } });
    expect(a.energy).toBe(100 - getDevice('ping').energy);
    expect(a.effects.ping).toBeGreaterThan(5.9);
    expect(a.deviceCooldowns[0]).toBeCloseTo(getDevice('ping').cooldown, 3);
    expect(useDevice(w, a, 0)).toBe(false); // cooling down
    a.energy = 10;
    expect(useDevice(w, a, 1)).toBe(false); // mine costs 30
    expect(a.deviceCooldowns[1]).toBe(0);
    expect(w.devices).toHaveLength(0);
  });

  it('device durability is added to the body', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['mine', 'ping'] })), spec('B', 'blue', loadout({ devices: [null, null] }))]);
    expect(w.getRobot(1)!.modules.body.max - w.getRobot(2)!.modules.body.max).toBeCloseTo(2 * 20 * DURABILITY_SCALE);
  });
});

describe('mines', () => {
  it('bury after 1.5 s, trigger on an enemy within 2.5 m and blast', async () => {
    const w = await makeArena();
    place(w, 1, [-29, 0, 0], 0);
    place(w, 2, [20, 0, 0], 180);
    run(w, 1, { 1: { device1: true } });
    expect(w.devices).toHaveLength(1);
    const m = w.devices[0]!;
    place(w, 1, [-29, 0, -8], 0);
    run(w, 60);
    expect(m.data['buried']).toBe(false);
    run(w, 40);
    expect(m.data['buried']).toBe(true);
    place(w, 2, [-28, 0, 0.5], 180);
    run(w, 2);
    expect(w.devices).toHaveLength(0);
    expect(w.getRobot(2)!.durabilityFraction()).toBeLessThan(1);
  });

  it('drain and tar mines empty energy / slow by 50% for 5 s', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['drainmine', 'tarmine'] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, 0], 0);
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-29, 0, 4], 0);
    w.getRobot(1)!.energy = 100;
    run(w, 1, { 1: { device2: true } });
    expect(w.devices).toHaveLength(2);
    place(w, 1, [-36, 0, -8], 0);
    run(w, 100);
    place(w, 2, [-29, 0, 2], 180);
    run(w, 2);
    const b = w.getRobot(2)!;
    expect(b.energy).toBe(0);
    expect(b.effects.slowMult).toBe(0.5);
    expect(b.effects.slowTime).toBeGreaterThan(4.9);
  });

  it('owner destroyed → their deployables deactivate', async () => {
    const w = await makeArena();
    place(w, 1, [-29, 0, 0], 0);
    run(w, 1, { 1: { device1: true } });
    expect(w.devices).toHaveLength(1);
    applyDamage(w, w.getRobot(1)!, 'body', 9999, { robotId: 2, weaponId: 't' });
    expect(w.devices).toHaveLength(0);
  });
});

describe('Bulkhead shield (§2.6)', () => {
  it('blocks enemy shots and robots; allies shoot and walk through', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['bulkhead', null] })), spec('B', 'red'), spec('C', 'blue')]);
    place(w, 1, [-29, 0, -6], 0); // wall centre 4 m ahead at z = -2
    run(w, 1, { 1: { device1: true } });
    expect(w.devices.map((d) => d.deviceId)).toEqual(['bulkhead']);
    place(w, 1, [-40, 0, -20], 0);
    place(w, 2, [-29, 0, -6], 0);
    place(w, 3, [-29, 0, 2], 180);

    // Ally (red) ray from behind the wall reaches the blue robot.
    const red = w.physics.raycast([-29, 1.7, -5], [0, 0, 1], 20, shotMask('red'), (t) => t.kind === 'capsule' || (t.kind === 'part' && t.robotId === 2));
    expect(red?.tag).toMatchObject({ kind: 'part', robotId: 3 });
    // Enemy (blue) ray hits the wall.
    const blue = w.physics.raycast([-29, 1.7, 1], [0, 0, -1], 20, shotMask('blue'), (t) => t.kind === 'capsule' || (t.kind === 'part' && t.robotId === 3));
    expect(blue?.tag.kind).toBe('device');
    expect(blue!.point[2]).toBeGreaterThan(-2);

    // Ally walks through.
    place(w, 3, [20, 0, 20], 180);
    run(w, 70, { 2: { moveY: 1 } });
    expect(w.getRobot(2)!.pos[2]).toBeGreaterThan(0);
    // Enemy is stopped.
    place(w, 2, [-40, 0, 20], 0);
    place(w, 3, [-29, 0, 2], 180);
    run(w, 60, { 3: { moveY: 1 } });
    expect(w.getRobot(3)!.pos[2]).toBeGreaterThan(-1.2);
  });

  it('enemy fire damages the wall until it breaks', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['bulkhead', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-40, 0, -20], 0);
    place(w, 2, [-29, 0, 4], 180);
    const wall = w.devices[0]!;
    run(w, 60, { 2: { fireL: true, fireR: true } });
    expect(wall.hp).toBeLessThan(wall.maxHp);
  });
});

describe('Pal turret', () => {
  it('activates after 2 s and shoots the closest enemy', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [-29, 0, 10], 180);
    run(w, 1, { 1: { device1: true } });
    place(w, 1, [-40, 0, -20], 0);
    w.drainEvents();
    run(w, 100);
    expect(w.drainEvents().some((e) => e.type === 'shot' && e.weaponId === 'pal')).toBe(false);
    run(w, 60);
    const shots = w.drainEvents().filter((e) => e.type === 'shot' && e.weaponId === 'pal');
    expect(shots.length).toBeGreaterThan(5);
    expect(w.getRobot(2)!.durabilityFraction()).toBeLessThan(1);
  });
});

describe('Stage 5 QA regressions (devices)', () => {
  it('at most three mines per robot in total, across mine types (oldest removed)', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['mine', 'tarmine'] })), spec('B', 'blue')]);
    const a = w.getRobot(1)!;
    const drop = (slot: 0 | 1, z: number): void => {
      place(w, 1, [-29, 0, z], 0);
      a.energy = 100;
      a.deviceCooldowns[slot] = 0;
      expect(useDevice(w, a, slot)).toBe(true);
    };
    drop(0, -10);
    drop(0, -6);
    drop(1, -2);
    drop(1, 2);
    const mines = w.devices.filter((d) => d.ownerId === 1);
    expect(mines).toHaveLength(3);
    // the first clamp mine (z = -10) was removed
    expect(mines.some((d) => Math.abs(d.pos[2] + 10) < 0.5)).toBe(false);
    expect(mines.map((d) => d.deviceId).sort()).toEqual(['mine', 'tarmine', 'tarmine']);
  });

  it('a deployed turret is solid: robots cannot drive through it, shots still hit it', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0); // turret 2.2 m ahead at z ≈ -3.8
    run(w, 1, { 1: { device1: true } });
    const t = w.devices.find((d) => d.deviceId === 'pal')!;
    expect(t).toBeDefined();
    place(w, 1, [-40, 0, -20], 0);
    // Enemy drives straight at it from the far side.
    place(w, 2, [t.pos[0], 0, t.pos[2] + 4], 180);
    run(w, 90, { 2: { moveY: 1, aimYaw: Math.PI } });
    const b = w.getRobot(2)!;
    expect(b.pos[2]).toBeGreaterThan(t.pos[2] + 0.5);
    // Shots (rays) still stop on the turret's box.
    const hit = w.physics.raycast([t.pos[0], t.pos[1] + 0.6, t.pos[2] + 3], [0, 0, -1], 10, shotMask('blue'), (tag) => tag.kind === 'capsule' || tag.kind === 'part');
    expect(hit?.tag).toMatchObject({ kind: 'device', entityId: t.id });
    // When it expires the blocker goes too.
    w.removeDevice(t, true);
    place(w, 2, [t.pos[0], 0, t.pos[2] + 4], 180);
    run(w, 90, { 2: { moveY: 1, aimYaw: Math.PI } });
    expect(b.pos[2]).toBeLessThan(t.pos[2] - 1);
  });

  it('a turret is refused where a robot stands', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', null] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    place(w, 2, [-29, 0, -3.8], 180);
    expect(useDevice(w, w.getRobot(1)!, 0)).toBe(false);
    expect(w.devices).toHaveLength(0);
  });
});

describe('Stage 5: device press feedback', () => {
  it('a Q press on cooldown or without energy emits deviceDenied with the reason', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['ping', 'mine'] })), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    run(w, 1, { 1: { device1: true } });
    w.drainEvents();
    run(w, 1, {});
    run(w, 1, { 1: { device1: true } });
    expect(w.drainEvents().find((e) => e.type === 'deviceDenied')).toMatchObject({ robotId: 1, slot: 0, reason: 'cooldown' });
    w.getRobot(1)!.energy = 5;
    run(w, 1, { 1: { device2: true } });
    expect(w.drainEvents().find((e) => e.type === 'deviceDenied')).toMatchObject({ slot: 1, reason: 'energy' });
  });
});
