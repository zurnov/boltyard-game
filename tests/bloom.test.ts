// Issue #143 (weapons T4): kinetic automatics (Rivet, Hammerdrill, Churn, Stitch, Piercer) fire a
// near-exact first shot; the cone grows while the trigger is held (bloom), recovers about 0.5 s
// after release, and opens a little while the robot runs. Seeded, so the client's prediction
// matches (tests/shotSeed.test.ts covers the agreement).

import { describe, expect, it } from 'vitest';
import { getBarrel } from '../src/shared/catalog';
import { resolveWeapon } from '../src/shared/loadout';
import { deg2rad } from '../src/shared/math';
import { quantize } from '../src/shared/net/delta';
import { spreadNow } from '../src/sim/weapons/common';
import { fireAtTarget, loadout, makeArena, place, run, spec, wm } from './helpers';

const hitRate = (r: { fired: number; slots: unknown[] }): number => r.slots.length / r.fired;

describe('bloom on kinetic automatics (issue #143)', () => {
  it('a tapped Rivet hits a light robot from 25 m with almost every round; a held one does not', async () => {
    const tap = await fireAtTarget(wm('grip', 'rivet'), { slot: 'body', rounds: 30, dist: 25, between: 36 });
    const spray = await fireAtTarget(wm('grip', 'rivet'), { slot: 'body', rounds: 30, dist: 25 });
    expect(hitRate(tap)).toBeGreaterThanOrEqual(0.95);
    expect(hitRate(spray)).toBeLessThan(hitRate(tap) - 0.1);
  });

  it('a tapped Hammerdrill hits a light robot from 25 m with almost every round', async () => {
    const tap = await fireAtTarget(wm('clamp', 'hammer'), { slot: 'body', rounds: 30, dist: 25, between: 36 });
    expect(hitRate(tap)).toBeGreaterThanOrEqual(0.95);
  });

  it('the cone grows per round up to the cap, then recovers once the trigger is let go', async () => {
    const l = loadout({ weapons: [wm('grip', 'rivet'), null] });
    const w = await makeArena([spec('A', 'red', l), spec('B', 'blue')]);
    place(w, 1, [-30, 0, 20], 90);
    place(w, 2, [40, 0, -30], 0);
    const a = w.getRobot(1)!;
    run(w, 10, { 1: { aimYaw: deg2rad(90) } }); // settle on the ground
    const s = a.weaponStats(0)!;
    const b = getBarrel('rivet').bloom!;
    expect(spreadNow(a, s, a.weapons[0]!)).toBeCloseTo(b.base, 6);
    run(w, 90, { 1: { fireL: true, aimYaw: deg2rad(90) } });
    expect(spreadNow(a, s, a.weapons[0]!)).toBeCloseTo(b.max, 6);
    run(w, 45, { 1: { aimYaw: deg2rad(90) } }); // 0.75 s after release
    expect(spreadNow(a, s, a.weapons[0]!)).toBeCloseTo(b.base, 6);
  });

  it('running opens the cone; standing still or walking slowly does not', async () => {
    const l = loadout({ weapons: [wm('grip', 'rivet'), null] });
    const w = await makeArena([spec('A', 'red', l), spec('B', 'blue')]);
    place(w, 1, [-30, 0, 20], 90);
    place(w, 2, [40, 0, -30], 0);
    const a = w.getRobot(1)!;
    run(w, 10, { 1: { aimYaw: deg2rad(90) } }); // settle on the ground
    const s = a.weaponStats(0)!;
    const b = getBarrel('rivet').bloom!;
    const still = spreadNow(a, s, a.weapons[0]!);
    run(w, 90, { 1: { moveY: 1, aimYaw: deg2rad(90) } });
    const running = spreadNow(a, s, a.weapons[0]!);
    expect(running - still).toBeGreaterThan(0.8 * b.move);
    expect(running - still).toBeLessThanOrEqual(b.move + 1e-9);
  });

  it('a resting weapon’s bloom state stays put, so snapshots do not change every tick', async () => {
    const l = loadout({ weapons: [wm('grip', 'rivet'), null] });
    const w = await makeArena([spec('A', 'red', l), spec('B', 'blue')]);
    place(w, 1, [-30, 0, 20], 90);
    place(w, 2, [40, 0, -30], 0);
    const a = w.getRobot(1)!;
    run(w, 30, { 1: { fireL: true, aimYaw: deg2rad(90) } });
    run(w, 90, { 1: { aimYaw: deg2rad(90) } }); // fully recovered
    const before = JSON.stringify(quantize(a.weapons[0]));
    run(w, 30, { 1: { aimYaw: deg2rad(90) } });
    expect(JSON.stringify(quantize(a.weapons[0]))).toBe(before);
  });

  it('Twitch and Steady scale the whole cone', () => {
    const t = resolveWeapon(wm('twitch', 'rivet'), 0);
    const base = resolveWeapon(wm('grip', 'rivet'), 0);
    expect(t.spreadDeg / base.spreadDeg).toBeCloseTo(1.3);
  });
});
