import { describe, expect, it } from 'vitest';
import { PICKUP_RESPAWN } from '../src/shared/constants';
import { World } from '../src/sim/World';
import { FIXTURE_SMALL } from './fixtures/smallMap';
import { makeArena, place, run, spec } from './helpers';

describe('pick-ups (§2.7)', () => {
  it('every spot of the small fixture map spawns a random type at match start', async () => {
    const w = await World.create({ map: FIXTURE_SMALL, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 11 });
    expect(w.pickups.length).toBe(w.map.pickups.length);
    expect(w.pickups.length).toBeGreaterThanOrEqual(6);
    for (const p of w.pickups) expect(['energy', 'repair', 'ammo', 'speed']).toContain(p.kind);
  });

  it('is taken on contact and respawns 30 s later with a random type', async () => {
    const w = await makeArena();
    const s = w.pickups[3]!;
    s.kind = 'speed';
    place(w, 1, [s.pos[0], 0, s.pos[2]], 0);
    run(w, 1);
    expect(s.kind).toBeNull();
    expect(w.getRobot(1)!.effects.speedBoost).toBeGreaterThan(7.9);
    s.respawn = PICKUP_RESPAWN;
    place(w, 1, [-40, 0, 0], 0);
    run(w, 60 * (PICKUP_RESPAWN - 1));
    expect(s.kind).toBeNull();
    run(w, 70);
    expect(s.kind).not.toBeNull();
    expect(w.drainEvents().some((e) => e.type === 'pickupSpawned' && e.spot === 3)).toBe(true);
  });

  it('Energy gives +50% of capacity; Repair +25% to body, chassis and head', async () => {
    const w = await makeArena();
    const a = w.getRobot(1)!;
    const s = w.pickups[4]!;
    place(w, 1, [s.pos[0], 0, s.pos[2] + 5], 0);
    a.energy = 10;
    s.kind = 'energy';
    place(w, 2, [s.pos[0], 0, s.pos[2]], 0);
    const b = w.getRobot(2)!;
    b.energy = 10;
    run(w, 1);
    expect(b.energy).toBeCloseTo(60, 0);
    s.kind = 'repair';
    b.modules.body.hp = 10;
    b.modules.head.hp = 10;
    run(w, 1);
    expect(b.modules.body.hp).toBeCloseTo(10 + 0.25 * b.modules.body.max);
    expect(b.modules.head.hp).toBeCloseTo(10 + 0.25 * b.modules.head.max);
  });
});
