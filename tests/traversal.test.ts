// Traversal and destructibles in the sim (§2.9, Stage 3 S): jump pads, elevators, props,
// and "never stuck" movement over kerbs, steps, ramp tops and through wrecks.

import { describe, expect, it } from 'vitest';
import { deg2rad, dist2D } from '../src/shared/math';
import { applyDamage, applySplash } from '../src/sim/damage';
import { canDeployAt } from '../src/sim/devices';
import { damageProp } from '../src/sim/props';
import { elevatorOffsetAt, elevatorTopY, jumpPadFlightTime, launchVelocity, TRAVERSAL_SUPPORTED } from '../src/sim/traversal';
import { GRAVITY } from '../src/shared/constants';
import { FRAMES } from '../src/shared/catalog/chassisParts';
import { loadout, makeArena, place, run, spec, wm } from './helpers';

describe('jump pads', () => {
  it('launch velocity lands exactly on the target with the requested apex', () => {
    const from: [number, number, number] = [0, 0, 0];
    const to: [number, number, number] = [12, 3, -5];
    const { vel, time } = launchVelocity(from, to, 4);
    const x = from[0] + vel[0] * time;
    const y = from[1] + vel[1] * time - 0.5 * GRAVITY * time * time;
    const z = from[2] + vel[2] * time;
    expect(x).toBeCloseTo(12, 5);
    expect(y).toBeCloseTo(3, 5);
    expect(z).toBeCloseTo(-5, 5);
    expect((vel[1] * vel[1]) / (2 * GRAVITY)).toBeCloseTo(3 + 4, 5); // apex 4 m above the higher end
    expect(TRAVERSAL_SUPPORTED).toBe(true);
  });

  it('launches a robot that drives onto the pad and lands it on the target, air control off', async () => {
    const w = await makeArena();
    place(w, 1, [10, 0, -26], 0); // 6 m south of the pad, facing +Z
    const r = w.getRobot(1)!;
    let launched = false;
    let maxY = 0;
    for (let i = 0; i < 60 * 6 && !(launched && r.grounded && !r.launch); i++) {
      // Hold W on the way in, then fight it with S / strafe in the air: it must not matter.
      const airborne = !!r.launch;
      run(w, 1, { 1: airborne ? { moveY: -1, moveX: 1 } : { moveY: 1 } });
      if (r.launch) launched = true;
      maxY = Math.max(maxY, r.pos[1]);
    }
    expect(launched).toBe(true);
    expect(w.drainEvents().some((e) => e.type === 'jumpPadLaunch' && e.robotId === 1 && e.pad === 0)).toBe(true);
    expect(r.launch).toBeNull();
    expect(r.grounded).toBe(true);
    expect(r.pos[1]).toBeCloseTo(3, 0);
    expect(dist2D(r.pos, [10, 3, -3])).toBeLessThan(1.5);
    expect(maxY).toBeGreaterThan(5.5);
    expect(r.durabilityFraction()).toBe(1); // no fall damage
    expect(jumpPadFlightTime(w.map.jumpPads![0]!)).toBeGreaterThan(1);
  });

  it('every chassis type lands on the pad target', async () => {
    // (Moved here from the old Wrenfield map's trampoline test when that map left the game. Its
    // "and stays up there" part depended on the size of that map's roofs: hover chassis carry
    // their speed several metres across the arena's 10 m platform, so here the landing counts.)
    const bad: string[] = [];
    for (const f of FRAMES) {
      const w = await makeArena([spec('A', 'red', loadout({ chassis: { frame: f.id, engine: 'stocker' } })), spec('B', 'blue')]);
      const r = w.getRobot(1)!;
      place(w, 1, [10, 0, -24], 0); // 4 m south of the pad, facing it
      let launched = false;
      for (let i = 0; i < 60 * 8 && !(launched && r.grounded && !r.launch); i++) {
        run(w, 1, { 1: r.launch ? {} : { moveY: 1 } });
        if (r.launch) launched = true;
      }
      const ok = launched && r.grounded && Math.abs(r.pos[1] - 3) < 0.4 && dist2D(r.pos, [10, 3, -3]) < 2.5;
      if (!ok) bad.push(`${f.id}: launched=${launched} at ${r.pos.map((v) => v.toFixed(2)).join(',')}`);
      w.dispose();
    }
    expect(bad).toEqual([]);
  });
});

describe('elevators', () => {
  it('cycle: dwell at the bottom, eased travel up, dwell at the top, travel down', () => {
    const def = { pos: [0, 0, 0] as [number, number, number], size: [3, 0.3, 3] as [number, number, number], rise: 4, travelTime: 2, dwell: 1 };
    expect(elevatorOffsetAt(def, 0.5)).toMatchObject({ offset: 0, phase: 'bottom' });
    expect(elevatorOffsetAt(def, 2).phase).toBe('up');
    expect(elevatorOffsetAt(def, 2).offset).toBeCloseTo(2, 5);
    expect(elevatorOffsetAt(def, 1.001).vel).toBeLessThan(0.05); // eased start
    expect(elevatorOffsetAt(def, 3.5)).toMatchObject({ offset: 4, phase: 'top' });
    expect(elevatorOffsetAt(def, 5).phase).toBe('down');
    expect(elevatorOffsetAt(def, 6.5)).toMatchObject({ offset: 0, phase: 'bottom' });
  });

  it('carries a robot up smoothly (no jitter, no falling through) and it can drive off at the top', async () => {
    const w = await makeArena();
    // Elevator 0: centre (16.5, 0, -3), 3 x 3, rise 3, travel 2 s, dwell 2 s; starts at the bottom.
    place(w, 1, [16.5, 0.05, -3], -90); // facing -X, toward the platform
    const r = w.getRobot(1)!;
    run(w, 10);
    let prevY = r.pos[1];
    let maxDrop = 0;
    let maxGap = 0;
    // Ride the whole way up.
    while (w.elevators[0]!.phase !== 'top') {
      run(w, 1);
      maxDrop = Math.max(maxDrop, prevY - r.pos[1]);
      maxGap = Math.max(maxGap, Math.abs(r.pos[1] - elevatorTopY(w, 0)));
      prevY = r.pos[1];
    }
    expect(maxDrop).toBeLessThan(0.01); // never moves down on the way up
    expect(maxGap).toBeLessThan(0.12); // stays on the platform surface
    expect(r.grounded).toBe(true);
    expect(r.pos[1]).toBeCloseTo(3, 1);
    expect(w.drainEvents().some((e) => e.type === 'elevatorDeparted' && e.dir === 'up')).toBe(true);
    // Drive off onto the raised platform (x 5..15, top 3).
    run(w, 60, { 1: { moveY: 1, aimYaw: deg2rad(-90) } });
    expect(r.pos[0]).toBeLessThan(14);
    expect(r.pos[1]).toBeCloseTo(3, 1);
  });

  it('rides back down with the platform', async () => {
    const w = await makeArena();
    w.time = 4.5; // top dwell
    run(w, 1);
    place(w, 1, [16.5, 3.05, -3], 0);
    const r = w.getRobot(1)!;
    let maxGap = 0;
    while (w.elevators[0]!.phase !== 'bottom') {
      run(w, 1);
      if (w.elevators[0]!.phase === 'down') maxGap = Math.max(maxGap, Math.abs(r.pos[1] - elevatorTopY(w, 0)));
    }
    expect(maxGap).toBeLessThan(0.2);
    expect(r.pos[1]).toBeLessThan(0.2);
    expect(r.grounded).toBe(true);
  });

  it('nobody gets crushed: a robot beside the rising column is pushed clear, never inside it', async () => {
    const w = await makeArena();
    // Overlapping the elevator's east edge (x 18) on the floor, half on, half off.
    place(w, 1, [18.6, 0.05, -3], 90);
    const r = w.getRobot(1)!;
    for (let i = 0; i < 60 * 5; i++) {
      run(w, 1);
      const top = elevatorTopY(w, 0);
      const inside = Math.abs(r.pos[0] - 16.5) < 1.5 && Math.abs(r.pos[2] + 3) < 1.5 && r.pos[1] < top - 0.3;
      expect(inside).toBe(false);
    }
    expect(r.alive).toBe(true);
  });
});

describe('destructible props', () => {
  it('block shots until destroyed, then break into nothing (collider gone)', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [wm('grip', 'dartline'), null] })), spec('B', 'blue')]);
    // Crate prop at (-5, 0, 10), 1.6 m tall. The left muzzle (~1.15 m to the robot's left, +X)
    // lines up with it; aim slightly down so the dart meets the crate, not the air above it.
    place(w, 1, [-5 - 1.15, 0, 2], 0);
    const pitch = Math.atan2(0.8 - 1.95, 10 - 3.3);
    run(w, 1, { 1: { fireL: true, aimPitch: pitch } });
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'propDamaged' && e.index === 0 && e.amount === 16)).toBe(true);
    const s1 = ev.find((e) => e.type === 'shot');
    expect(s1 && s1.type === 'shot' && s1.to[2]).toBeLessThan(9.3);
    damageProp(w, 0, 999, { robotId: 1, weaponId: 'test' });
    expect(w.props[0]!.destroyed).toBe(true);
    expect(w.drainEvents().some((e) => e.type === 'propDestroyed' && e.index === 0 && !e.exploded)).toBe(true);
    run(w, 60, { 1: { fireL: true, aimPitch: pitch } });
    const s2 = w.drainEvents().find((e) => e.type === 'shot');
    expect(s2 && s2.type === 'shot' && s2.to[2]).toBeGreaterThan(11); // passes where the crate was
  });

  it('block movement until destroyed', async () => {
    const w = await makeArena();
    place(w, 1, [-5, 0, 6], 0);
    const r = w.getRobot(1)!;
    run(w, 90, { 1: { moveY: 1 } });
    expect(r.pos[2]).toBeLessThan(10 - 0.8 - 0.8); // stopped by the crate (capsule radius 0.9)
    damageProp(w, 0, 999, { robotId: 2, weaponId: 'test' });
    run(w, 60, { 1: { moveY: 1 } });
    expect(r.pos[2]).toBeGreaterThan(11);
  });

  it('an explosive barrel blows up when destroyed, hurting the destroyer’s enemies only', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue'), spec('C', 'red')]);
    place(w, 2, [5, 0, 14], 0); // enemy of A, 2 m from the barrel
    place(w, 3, [5, 0, 10], 0); // A's teammate, also 2 m away
    place(w, 1, [5, 0, 0], 0);
    damageProp(w, 1, 999, { robotId: 1, weaponId: 'test' });
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'propDestroyed' && e.index === 1 && e.exploded)).toBe(true);
    expect(ev.some((e) => e.type === 'explosion' && e.weaponId === 'prop:barrel')).toBe(true);
    expect(w.getRobot(2)!.durabilityFraction()).toBeLessThan(1);
    expect(w.getRobot(3)!.durabilityFraction()).toBe(1);
  });

  it('take splash with falloff and survive snapshots', async () => {
    const w = await makeArena();
    applySplash(w, [-5, 0.8, 8.5], 3, 30, { robotId: 1, weaponId: 'test' });
    const p = w.props[0]!;
    expect(p.hp).toBeLessThan(p.maxHp);
    expect(p.hp).toBeGreaterThan(p.maxHp - 30);
    damageProp(w, 0, 999, { robotId: 1, weaponId: 'test' });
    const snap = w.snapshot();
    expect(snap.props?.[0]?.destroyed).toBe(true);
    expect(snap.elevators?.length).toBe(1);
    const w2 = await makeArena();
    w2.applySnapshot(snap);
    expect(w2.props[0]!.destroyed).toBe(true);
    // The restored world has no collider there any more: a robot drives straight through.
    place(w2, 1, [-5, 0, 6], 0);
    run(w2, 90, { 1: { moveY: 1 } });
    expect(w2.getRobot(1)!.pos[2]).toBeGreaterThan(11);
  });
});

describe('deployables: placement rules (§2.6)', () => {
  it('cannot be deployed on a jump pad, an elevator, a prop or on top of another deployable', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['mine', 'mine'] })), spec('B', 'blue')]);
    expect(canDeployAt(w, [10, 0, -20])).toBe(false); // jump pad
    expect(canDeployAt(w, [16.5, 0, -3])).toBe(false); // elevator
    expect(canDeployAt(w, [-5, 0, 10])).toBe(false); // crate prop
    expect(canDeployAt(w, [-29, 0, 0])).toBe(true);
    place(w, 1, [10, 0, -20], 0);
    const a = w.getRobot(1)!;
    a.padCooldown = 99; // keep it standing on the pad
    run(w, 1, { 1: { device1: true } });
    expect(w.devices).toHaveLength(0);
    expect(a.energy).toBe(a.stats.energyCapacity); // refused: nothing spent
    place(w, 1, [-29, 0, 0], 0);
    run(w, 1, { 1: { device1: true } });
    expect(w.devices).toHaveLength(1);
    run(w, 1, { 1: { device2: true } }); // same spot: refused
    expect(w.devices).toHaveLength(1);
  });

  it('turrets and walls are not placed through walls', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ devices: ['pal', 'bulkhead'] })), spec('B', 'blue')]);
    place(w, 1, [-20, 0, -9.5], 0); // facing the 2 m crate box 1.5 m ahead
    run(w, 1, { 1: { device1: true } });
    run(w, 1, { 1: { device2: true } });
    expect(w.devices).toHaveLength(0);
  });
});

describe('never stuck (§2.4)', () => {
  it('drives over a 0.3 m kerb and a 0.4 m step', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ chassis: { frame: 'bulwark', engine: 'stocker' }, body: { shell: 'vault', batteries: ['cell'] } })), spec('B', 'blue')]);
    place(w, 1, [-12, 0, -26], 90);
    const r = w.getRobot(1)!;
    run(w, 150, { 1: { moveY: 1 } });
    expect(r.pos[0]).toBeGreaterThan(0);
  });

  it('drives up a ramp and over the ramp top onto the block, and off the far edge', async () => {
    const w = await makeArena();
    place(w, 1, [-2, 0, 9], 0);
    const r = w.getRobot(1)!;
    run(w, 90, { 1: { moveY: 1 } });
    expect(r.pos[1]).toBeCloseTo(2, 0);
    expect(r.pos[2]).toBeGreaterThan(21);
    run(w, 90, { 1: { moveY: 1 } });
    expect(r.pos[2]).toBeGreaterThan(29);
    expect(r.pos[1]).toBeLessThan(0.2);
  });

  it('wrecks do not block movement; living robots block but cannot be pushed through walls', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue'), spec('C', 'blue')]);
    place(w, 2, [-29, 0, 4], 0);
    applyDamage(w, w.getRobot(2)!, 'body', 9999, { robotId: 1, weaponId: 'test' });
    place(w, 1, [-29, 0, 0], 0);
    run(w, 60, { 1: { moveY: 1 } });
    expect(w.getRobot(1)!.pos[2]).toBeGreaterThan(6);
    // Push C against the north wall: C stays inside the arena.
    place(w, 3, [0, 0, 33], 0);
    place(w, 1, [0, 0, 29], 0);
    run(w, 120, { 1: { moveY: 1 } });
    const c = w.getRobot(3)!;
    expect(c.pos[2]).toBeLessThan(35 - 0.8);
    expect(w.getRobot(1)!.pos[2]).toBeLessThan(c.pos[2]);
  });
});
