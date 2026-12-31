// Issues #139 / #141 (weapons T2 / T8): energy weapons, precision rifles and single projectiles
// go exactly where the crosshair is ("trust the aim"); on such an exact barrel, Twitch and
// Steady trade range instead of spread.

import { describe, expect, it } from 'vitest';
import { dirToYawPitch, sub } from '../src/shared/math';
import { getBarrel } from '../src/shared/catalog';
import { resolveWeapon } from '../src/shared/loadout';
import type { ModuleSlot } from '../src/shared/types';
import type { SimEvent } from '../src/sim/events';
import { aimOrigin } from '../src/sim/weapons/common';
import { loadout, makeArena, place, run, spec, wm } from './helpers';

type Damage = Extract<SimEvent, { type: 'damage' }>;

/** Fire `rounds` rounds from `dist` m with the crosshair on the target's `slot`; returns the slots hit. */
async function fireAt(weapon: ReturnType<typeof wm>, slot: ModuleSlot, rounds: number, dist: number): Promise<{ fired: number; slots: ModuleSlot[] }> {
  const l = loadout({ chassis: { frame: 'dasher', engine: 'stocker' }, body: { shell: 'keg', batteries: ['cell'] }, weapons: [weapon, null] });
  const w = await makeArena([spec('A', 'red', l), spec('B', 'blue')], 5);
  place(w, 1, [-30, 0, -20], 90);
  place(w, 2, [-30 + dist, 0, -20], -90);
  const a = w.getRobot(1)!;
  const b = w.getRobot(2)!;
  const slots: ModuleSlot[] = [];
  for (let t = 0; t < 1500 && a.weapons[0]!.shotsFired < rounds; t++) {
    for (const m of Object.values(b.modules)) if (m.present) (m.hp = m.max), (m.destroyed = false);
    a.energy = a.stats.energyCapacity;
    const yp = dirToYawPitch(sub(w.moduleBox(b, slot).center, aimOrigin(w, a)));
    run(w, 1, { 1: { fireL: true, aimYaw: yp.yaw, aimPitch: yp.pitch } });
    for (const e of w.drainEvents()) if (e.type === 'damage' && !(e as Damage).splash && (e as Damage).targetId === 2) slots.push((e as Damage).slot);
  }
  run(w, 120); // projectiles in flight land
  for (const e of w.drainEvents()) if (e.type === 'damage' && !(e as Damage).splash && (e as Damage).targetId === 2) slots.push((e as Damage).slot);
  return { fired: a.weapons[0]!.shotsFired, slots };
}

describe('exact weapons (issue #139)', () => {
  const exact: [string, ReturnType<typeof wm>, number][] = [
    ['Zapper', wm('grip', 'zapper'), 25],
    ['Lancet', wm('clamp', 'lancet'), 50],
    ['Arc', wm('clamp', 'arc'), 48],
    ['Dartline', wm('grip', 'dartline'), 60],
    ['Longshot', wm('yoke', 'longshot'), 75],
    ['Needle', wm('grip', 'needle'), 60],
    ['Slugger', wm('clamp', 'slugger'), 75],
    ['Skipper', wm('grip', 'skipper'), 60],
    ['Haymaker', wm('yoke', 'haymaker'), 60],
  ];
  for (const [name, weapon, dist] of exact) {
    it(`${name} hits the head under the crosshair with every round from ${dist} m`, async () => {
      const { fired, slots } = await fireAt(weapon, 'head', 12, dist);
      expect(fired).toBeGreaterThanOrEqual(12);
      expect(slots.length).toBe(fired);
      expect(slots.every((s) => s === 'head')).toBe(true);
    });
  }
});

describe('Twitch and Steady on exact barrels (issue #141)', () => {
  it('Twitch on an exact barrel costs range, not spread', () => {
    const s = resolveWeapon(wm('twitch', 'zapper'), 0);
    expect(s.spreadDeg).toBe(0);
    expect(s.range).toBeCloseTo(45 * 0.8);
  });
  it('Steady on an exact barrel adds range', () => {
    expect(resolveWeapon(wm('steady', 'dartline'), 0).range).toBeCloseTo(80 * 1.15);
  });
  it('on a barrel with spread they still scale spread and leave range alone', () => {
    const t = resolveWeapon(wm('twitch', 'rivet'), 0);
    expect(t.spreadDeg).toBeCloseTo(getBarrel('rivet').spreadDeg * 1.3);
    expect(t.range).toBe(45);
  });
});
