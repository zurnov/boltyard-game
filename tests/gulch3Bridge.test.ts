// Issue #91: the Rail bridge on the Gulch's terrain map (gulch3) is a built deck (top at 0, 30 m
// long) whose ends rest on terrain: the pool's 45° rock abutments, falling to the riverbed under it.
// Robots stand on terrain in the sim's own code and on built pieces through the character
// controller (issue #156); here the two meet: driving across the deck keeps a robot on the deck
// from bank top to bank top (it is not pulled into the deck at either end), a robot in the bed
// drives under the bridge without being lifted onto it, and a robot scrambling up an abutment
// under the deck stays under it (the deck is a ceiling there, never a floor it pops up onto).

import { describe, expect, it } from 'vitest';
import { GULCH3, groundAt } from '../src/shared/maps/gulch3';
import { registerDevMap } from '../src/shared/maps/devMaps';
import type { Vec3 } from '../src/shared/types';
import { World } from '../src/sim/World';
import { place, run, spec } from './helpers';

registerDevMap(GULCH3.id);

async function world(): Promise<World> {
  const w = await World.create({ map: GULCH3.id, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 3 });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 300;
  w.pickups.forEach((p) => {
    p.kind = null;
    p.respawn = 1e9;
  });
  w.drainEvents();
  // the other robot waits in blue's yard, out of the way
  place(w, 2, [92, groundAt(92, 30), 30], -90);
  return w;
}

const onGround = (x: number, z: number): Vec3 => [x, groundAt(x, z), z];

/** Drive robot 1 toward yaw (degrees; 90 = +x, 0 = +z) for up to `ticks`, stopping when `until` holds; its positions. */
function drive(w: World, yaw: number, ticks: number, until: (p: Vec3) => boolean = () => false): Vec3[] {
  const out: Vec3[] = [];
  for (let n = 0; n < ticks; n++) {
    run(w, 1, { 1: { moveY: 1, aimYaw: (yaw * Math.PI) / 180 } });
    const p = w.getRobot(1)!.pos;
    out.push([...p] as Vec3);
    if (until(p)) break;
  }
  return out;
}

describe('gulch3: the Rail bridge over the terrain banks', () => {
  it('the banks fall away under both ends of the deck (the bridge does stand over terrain slopes)', () => {
    for (const x of [-12, 12]) expect(groundAt(x, 6), `ground under the deck at x ${x}`).toBeLessThan(-1.5);
    expect(groundAt(0, 3), 'the pool under the middle').toBeLessThan(-8);
    for (const x of [-20, 20]) expect(Math.abs(groundAt(x, 6)), `the approach at x ${x}`).toBeLessThan(0.05);
  });

  for (const [from, to, yaw] of [
    [-22, 22, 90],
    [22, -22, -90],
  ] as const) {
    it(`a robot drives across the deck from bank top to bank top (x ${from} → ${to}) and never leaves it`, async () => {
      const w = await world();
      place(w, 1, onGround(from, 6), yaw);
      const path = drive(w, yaw, 900, (p) => (to > 0 ? p[0] > to : p[0] < to));
      const end = path[path.length - 1]!;
      expect(to > 0 ? end[0] > to : end[0] < to, `reached x ${to} (ended at ${end[0].toFixed(1)})`).toBe(true);
      const over = path.filter((p) => Math.abs(p[0]) < 15);
      expect(over.length).toBeGreaterThan(30);
      expect(Math.min(...over.map((p) => p[1])), 'lowest point over the deck').toBeGreaterThan(-0.2);
      expect(Math.max(...path.map((p) => p[1])), 'highest point').toBeLessThan(0.6);
      // no stall at the seams where the deck meets the banks: 48 m in well under 10 s
      expect(path.length).toBeLessThan(10 * 60);
      w.dispose();
    });
  }

  it('a robot in the riverbed drives under the bridge from the north reach to the south side, staying in the bed', async () => {
    const w = await world();
    place(w, 1, onGround(2, 18), 180);
    const path = drive(w, 180, 600, (p) => p[2] < -14);
    const end = path[path.length - 1]!;
    expect(end[2], 'reached the south side').toBeLessThan(-14);
    expect(Math.max(...path.map((p) => p[1])), 'never lifted toward the deck').toBeLessThan(-6);
    w.dispose();
  });

  for (const [x, yaw] of [
    [-10, -90],
    [10, 90],
  ] as const) {
    it(`a robot scrambling up the bank under the deck (from x ${x}) stays under it`, async () => {
      const w = await world();
      place(w, 1, onGround(x, 6), yaw);
      const path = drive(w, yaw, 240);
      expect(Math.max(...path.map((p) => p[1])), 'stays below the deck').toBeLessThan(-1);
      const end = path[path.length - 1]!;
      expect(Math.abs(end[0]), 'still under the deck').toBeLessThan(15);
      w.dispose();
    });
  }
});
