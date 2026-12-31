// Movement (§2.4): one camera-relative scheme for every chassis type, chassis turns to the
// direction of travel, wheelers swing round while hovers slide; terrain slow (§2.4).

import { describe, expect, it } from 'vitest';
import { deg2rad, wrapAngle } from '../src/shared/math';
import { effectiveAccel, effectiveTurnRate, speedMultiplier } from '../src/sim/movement';
import { terrainAt } from '../src/sim/terrain';
import { loadout, makeArena, makeWorld, place, run, spec, wm } from './helpers';

const frame = (f: string) => loadout({ chassis: { frame: f, engine: 'stocker' } });

describe('one movement scheme (§2.4)', () => {
  for (const f of ['scoot', 'drift', 'grinder', 'stilt']) {
    it(`${f}: W moves toward the aim, A/D strafe relative to it`, async () => {
      const w = await makeArena([spec('A', 'red', frame(f)), spec('B', 'blue')]);
      place(w, 1, [-36, 0, -4], 90); // aim/facing +X
      const r = w.getRobot(1)!;
      run(w, 90, { 1: { moveY: 1, aimYaw: deg2rad(90) } });
      expect(r.pos[0]).toBeGreaterThan(-36 + 4);
      expect(Math.abs(r.pos[2] + 4)).toBeLessThan(0.5);
      place(w, 1, [-36, 0, -4], 90);
      // D = strafe right of the aim: aim +X -> right is +Z (local +X is the robot's LEFT)
      run(w, 120, { 1: { moveX: 1, aimYaw: deg2rad(90) } });
      expect(r.pos[2]).toBeGreaterThan(-4 + 3);
      // The chassis turned to face the travel direction (+Z = yaw 0), upper body still aims +X
      expect(Math.abs(wrapAngle(r.chassisYaw))).toBeLessThan(0.2);
      expect(Math.abs(wrapAngle(r.upperYaw - deg2rad(90)))).toBeLessThan(0.05);
    });
  }

  it('a wheeler swings round before reaching speed sideways (a walker side-steps sooner)', async () => {
    // Scoot (wheeler) and Stilt (walker) are both Light: same acceleration, different alignment.
    const w = await makeArena([spec('A', 'red', frame('scoot')), spec('B', 'red', frame('stilt')), spec('C', 'blue')]);
    place(w, 1, [-36, 0, -10], 90);
    place(w, 2, [-42, 0, -10], 90);
    const strafe = { moveX: 1, aimYaw: deg2rad(90) };
    run(w, 15, { 1: strafe, 2: strafe });
    const wheel = w.getRobot(1)!;
    const walker = w.getRobot(2)!;
    const sideways = (r: typeof wheel) => Math.abs(r.vel[2]) / r.stats.topSpeed;
    expect(sideways(walker)).toBeGreaterThan(sideways(wheel) + 0.05);
    // Given time, the wheeler gets up to full speed in the new direction too
    run(w, 60, { 1: strafe });
    expect(Math.abs(wheel.vel[2])).toBeCloseTo(wheel.stats.topSpeed, 0);
  });

  it('a hover slides: it coasts much farther than a wheeler after letting go', async () => {
    const w = await makeArena([spec('A', 'red', frame('scoot')), spec('B', 'red', frame('drift')), spec('C', 'blue')]);
    place(w, 1, [-44, 0, -5], 90);
    place(w, 2, [-44, 0, 5], 90);
    run(w, 90, { 1: { moveY: 1 }, 2: { moveY: 1 } });
    const a = w.getRobot(1)!;
    const b = w.getRobot(2)!;
    const x = [a.pos[0], b.pos[0]];
    run(w, 90);
    expect(b.pos[0] - x[1]!).toBeGreaterThan((a.pos[0] - x[0]!) * 1.5);
  });

  it('upper body turn rate is limited, slower for heavier shells', async () => {
    const heavy = loadout({ chassis: { frame: 'bulwark', engine: 'stocker' }, body: { shell: 'vault', batteries: ['cell'] } });
    const w = await makeArena([spec('A', 'red'), spec('B', 'red', heavy), spec('C', 'blue')]);
    place(w, 1, [-36, 0, -6], 0);
    place(w, 2, [-36, 0, 6], 0);
    run(w, 10, { 1: { aimYaw: Math.PI * 0.99 }, 2: { aimYaw: Math.PI * 0.99 } });
    expect(w.getRobot(1)!.upperYaw).toBeGreaterThan(w.getRobot(2)!.upperYaw);
  });
});

describe('terrain (§2.4)', () => {
  it('the molten channel slows by 30% minus the frame terrain stat, and burns the chassis; hovers ignore it', async () => {
    const w = await makeArena([spec('A', 'red', frame('scoot')), spec('B', 'red', frame('drift')), spec('C', 'blue')]);
    expect(terrainAt(w.map, [-15, 0.1, 5])).toEqual({ slow: 0.3, dps: 15 });
    expect(terrainAt(w.map, [-20, 0, 5])).toEqual({ slow: 0, dps: 0 });
    place(w, 1, [-15, 0.2, 3], 0);
    place(w, 2, [-15, 0.2, -3], 180);
    run(w, 30);
    const scoot = w.getRobot(1)!;
    const drift = w.getRobot(2)!;
    expect(scoot.terrainSlow).toBeCloseTo(0.3 * (1 - 0.2));
    expect(drift.terrainSlow).toBe(0);
    expect(scoot.modules.chassis.hp).toBeLessThan(scoot.modules.chassis.max);
    expect(drift.modules.chassis.hp).toBe(drift.modules.chassis.max);
  });
});

describe('chassis character and weight feel (§2.4)', () => {
  const build = (f: string, shell = 'tin', weapons = loadout().weapons) => loadout({ chassis: { frame: f, engine: 'stocker' }, body: { shell, batteries: shell === 'tin' || shell === 'keg' || shell === 'vault' ? ['cell'] : ['cell', 'cell'] }, weapons });

  it('a tracker pivots on the spot; a wheeler cannot (it turns as it gets going)', async () => {
    const w = await makeArena([spec('A', 'red', build('dasher', 'keg')), spec('B', 'red', build('grinder', 'keg')), spec('C', 'blue')]);
    const wheeler = w.getRobot(1)!;
    const tracker = w.getRobot(2)!;
    expect(effectiveTurnRate(wheeler, 0)).toBeLessThan(effectiveTurnRate(wheeler, wheeler.stats.topSpeed));
    expect(effectiveTurnRate(tracker, 0)).toBeCloseTo(effectiveTurnRate(tracker, tracker.stats.topSpeed));
    place(w, 1, [-36, 0, -10], 0);
    place(w, 2, [-36, 0, 10], 0);
    // Both want to go +X (90° turn) from a standstill.
    run(w, 12, { 1: { moveX: -1, aimYaw: 0 }, 2: { moveX: -1, aimYaw: 0 } });
    expect(Math.abs(tracker.chassisYaw)).toBeGreaterThan(Math.abs(wheeler.chassisYaw) * 1.3);
  });

  it('heavier builds accelerate and turn slower even under the weight limit; walkers mind it least', async () => {
    const light = build('strut', 'keg', [null, null]);
    const heavy = build('strut', 'vault', [wm('clamp', 'hammer'), wm('clamp', 'hammer')]);
    const w = await makeArena([spec('A', 'red', light), spec('B', 'red', heavy), spec('C', 'blue')]);
    const a = w.getRobot(1)!;
    const b = w.getRobot(2)!;
    expect(b.stats.overweight).toBe(false);
    expect(effectiveAccel(b)).toBeLessThan(effectiveAccel(a));
    expect(effectiveTurnRate(b, 5)).toBeLessThan(effectiveTurnRate(a, 5));
    const wl = await makeArena([spec('A', 'red', build('dasher', 'vault', heavy.weapons)), spec('B', 'red', heavy), spec('C', 'blue')]);
    const lossWheeler = 1 - effectiveAccel(wl.getRobot(1)!) / wl.getRobot(1)!.stats.accel;
    const lossWalker = 1 - effectiveAccel(wl.getRobot(2)!) / wl.getRobot(2)!.stats.accel;
    expect(lossWalker).toBeLessThan(lossWheeler);
  });

  it('a walker stops short, a hover slides on', async () => {
    const w = await makeArena([spec('A', 'red', build('stilt')), spec('B', 'red', build('drift')), spec('C', 'blue')]);
    place(w, 1, [-44, 0, -5], 90);
    place(w, 2, [-44, 0, 5], 90);
    run(w, 120, { 1: { moveY: 1 }, 2: { moveY: 1 } });
    const x = [w.getRobot(1)!.pos[0], w.getRobot(2)!.pos[0]];
    run(w, 120);
    const walkerCoast = w.getRobot(1)!.pos[0] - x[0]!;
    const hoverCoast = w.getRobot(2)!.pos[0] - x[1]!;
    expect(walkerCoast).toBeLessThan(2.5);
    expect(hoverCoast).toBeGreaterThan(walkerCoast * 3);
  });

  it('overweight, tar, speed pick-up and jury-rig all scale top speed', async () => {
    const over = build('scoot', 'octo', [wm('grip', 'rivet'), wm('grip', 'rivet'), wm('grip', 'rivet'), wm('grip', 'rivet')]);
    const w = await makeArena([spec('A', 'red', over), spec('B', 'blue')]);
    const a = w.getRobot(1)!;
    expect(a.stats.overweight).toBe(true);
    expect(a.stats.topSpeed).toBeLessThan(11.5 * 0.5);
    const b = w.getRobot(2)!;
    b.effects.slowTime = 3;
    b.effects.slowMult = 0.5;
    expect(speedMultiplier(b)).toBeCloseTo(0.5);
    b.effects.speedBoost = 3;
    expect(speedMultiplier(b)).toBeCloseTo(0.5 * 1.4);
  });
});

describe('Stage 5 QA regressions (movement feel)', () => {
  it('reversing at full speed brakes at least as hard as letting go (no long slide on S)', async () => {
    const w = await makeArena([spec('A', 'red', frame('scoot')), spec('B', 'red', frame('scoot')), spec('C', 'blue')]);
    place(w, 1, [-44, 0, -5], 90);
    place(w, 2, [-44, 0, 5], 90);
    run(w, 90, { 1: { moveY: 1, aimYaw: deg2rad(90) }, 2: { moveY: 1, aimYaw: deg2rad(90) } });
    const a = w.getRobot(1)!;
    const b = w.getRobot(2)!;
    const x0 = [a.pos[0], b.pos[0]];
    // A presses S (reverse), B lets go: A must not slide farther forward than B.
    run(w, 40, { 1: { moveY: -1, aimYaw: deg2rad(90) }, 2: { aimYaw: deg2rad(90) } });
    expect(a.pos[0] - x0[0]!).toBeLessThanOrEqual(b.pos[0] - x0[1]! + 0.05);
    // and after a second A is moving backwards (−X)
    run(w, 30, { 1: { moveY: -1, aimYaw: deg2rad(90) } });
    expect(a.vel[0]).toBeLessThan(-0.5);
  });
});

describe('sliding along a wall', () => {
  // The small fixture map's long wall (the gallery) at z = 24, from (∓20, 18) at an angle into it; the wall ends in a corner
  // at x ≈ ±10.5. The starter robot's top speed is 11.5 m/s (catalog).
  for (const [x0, yaw] of [[-20, 45], [-20, 30], [-20, 20], [20, -45], [20, -30], [-20, 70]] as [number, number][]) {
    it(`pressed into the wall at ${Math.abs(yaw)}° going ${yaw > 0 ? 'east' : 'west'}, the robot keeps its speed along it (no dead stops)`, async () => {
      const w = await makeWorld();
      const r = w.robots[0]!;
      place(w, r.id, [x0, 0, 18], yaw);
      let prev = 0;
      let sliding = 0;
      let from: { t: number; x: number } | null = null;
      let to: { t: number; x: number } | null = null;
      const stops: string[] = [];
      for (let t = 0; t < 480 && r.pos[0] * Math.sign(yaw) < 10.3; t++) {
        const z = r.pos[2];
        run(w, 1, { [r.id]: { moveY: 1 } });
        const speed = Math.hypot(r.vel[0], r.vel[2]);
        // sliding for a while, and half the speed is gone in one tick
        if (sliding > 10 && prev > 3 && speed < prev * 0.5) stops.push(`tick ${t} at x ${r.pos[0].toFixed(1)}: ${prev.toFixed(1)} → ${speed.toFixed(1)} m/s`);
        sliding = Math.abs(r.pos[2] - z) < 0.02 && speed > 2 ? sliding + 1 : 0;
        if (sliding > 30) {
          from ??= { t, x: r.pos[0] }; // up to speed along the wall
          to = { t, x: r.pos[0] };
        }
        prev = speed;
      }
      expect(stops).toEqual([]);
      // over the whole slide it averages the wall-ward share of its top speed
      const along = 11.5 * Math.sin(deg2rad(Math.abs(yaw)));
      expect(to!.t - from!.t).toBeGreaterThan(45);
      expect(Math.abs(to!.x - from!.x) / ((to!.t - from!.t) / 60)).toBeGreaterThan(along * 0.9);
      // pushed on against the wall or its corner it stays on the floor
      run(w, 120, { [r.id]: { moveY: 1 } });
      expect(r.pos[1]).toBeCloseTo(0.05, 2);
    });
  }
});
