// Issue #142 (weapons T3): shotguns and the Volley fire fixed patterns (Overwatch 2020 style) —
// the same shape every round, fixed to the view, with a tiny seeded jitter on the kinetic
// shotguns and none on the energy Sparkler or the Volley's rockets.

import { describe, expect, it } from 'vitest';
import { deg2rad } from '../src/shared/math';
import type { Vec3 } from '../src/shared/types';
import { fireAtTarget, loadout, makeArena, place, run, spec, wm } from './helpers';

const angle = (a: Vec3, b: Vec3): number => {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb))));
};

/** Pellet directions of each round fired by a standing robot aiming level along +x. */
async function rounds(weapon: ReturnType<typeof wm>, n: number): Promise<Vec3[][]> {
  const l = loadout({ chassis: { frame: 'dasher', engine: 'stocker' }, body: { shell: 'keg', batteries: ['cell'] }, weapons: [weapon, null] });
  const w = await makeArena([spec('A', 'red', l), spec('B', 'blue')], 9);
  place(w, 1, [-30, 0, 20], 90);
  place(w, 2, [40, 0, -30], 0);
  const a = w.getRobot(1)!;
  const out: Vec3[][] = [];
  for (let t = 0; t < 1200 && out.length < n; t++) {
    a.energy = a.stats.energyCapacity;
    const before = w.projectiles.map((p) => p.id);
    run(w, 1, { 1: { fireL: true, aimYaw: deg2rad(90), aimPitch: 0.05 } });
    const dirs: Vec3[] = [];
    for (const e of w.drainEvents()) if (e.type === 'shot' && e.robotId === 1) dirs.push([e.to[0] - e.from[0], e.to[1] - e.from[1], e.to[2] - e.from[2]]);
    for (const p of w.projectiles) if (!before.includes(p.id) && p.ownerId === 1) dirs.push(p.vel);
    if (dirs.length) out.push(dirs);
  }
  return out;
}

describe('fixed patterns (issue #142)', () => {
  it('the Sparkler fires exactly the same five-spark shape every round', async () => {
    const r = await rounds(wm('grip', 'sparkler'), 4);
    expect(r[0]).toHaveLength(5);
    for (const round of r.slice(1)) for (let k = 0; k < 5; k++) expect(angle(round[k]!, r[0]![k]!)).toBeLessThan(1e-6);
  });

  it('the Volley fires the same four-rocket square every round', async () => {
    const r = await rounds(wm('clamp', 'volley'), 3);
    expect(r[0]).toHaveLength(4);
    for (const round of r.slice(1)) for (let k = 0; k < 4; k++) expect(angle(round[k]!, r[0]![k]!)).toBeLessThan(1e-6);
  });

  for (const [name, weapon] of [
    ['Pepper', wm('grip', 'pepper')],
    ['Slag', wm('yoke', 'slag')],
  ] as const) {
    it(`${name} keeps its shape, each pellet within its 0.3° jitter`, async () => {
      const r = await rounds(weapon, 6);
      expect(r[0]).toHaveLength(5);
      // two rounds' pellet k differ by at most two jitters (0.6°); random 6-7° cones would not
      for (const round of r.slice(1)) for (let k = 0; k < 5; k++) expect(angle(round[k]!, r[0]![k]!)).toBeLessThan(deg2rad(0.6) + 1e-9);
      // and the pellets are not all the same: there is a shape
      expect(angle(r[0]![1]!, r[0]![2]!)).toBeGreaterThan(deg2rad(3));
    });
  }

  it('the Slag pattern is a horizontal line', async () => {
    const [first] = await rounds(wm('yoke', 'slag'), 1);
    const ys = first!.map((d) => d[1] / Math.hypot(...d));
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(Math.sin(deg2rad(0.8)));
  });

  const onTarget: [string, ReturnType<typeof wm>, number, number][] = [
    ['Pepper', wm('grip', 'pepper'), 10, 0.95],
    ['Slag', wm('yoke', 'slag'), 8, 0.95],
    ['Sparkler', wm('grip', 'sparkler'), 10, 1],
    ['Volley', wm('clamp', 'volley'), 25, 1],
  ];
  for (const [name, weapon, dist, share] of onTarget) {
    it(`${name}: at least ${share * 100}% of pellets land on a light robot from ${dist} m`, async () => {
      const { fired, slots } = await fireAtTarget(weapon, { slot: 'body', rounds: 10, dist });
      const per = name === 'Volley' ? 4 : 5;
      expect(slots.length / (fired * per)).toBeGreaterThanOrEqual(share);
    });
  }
});
