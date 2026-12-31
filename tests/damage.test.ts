import { describe, expect, it } from 'vitest';
import { getShell } from '../src/shared/catalog';
import { DURABILITY_SCALE, JURY_RIG_SPEED_MULT, JURY_RIG_TIME } from '../src/shared/constants';
import { applyDamage, applySplash } from '../src/sim/damage';
import { reversedMove, speedMultiplier } from '../src/sim/movement';
import { repairPickup } from '../src/sim/pickups';
import { fourArm, loadout, makeArena, place, run, spec } from './helpers';

const src = (id: number) => ({ robotId: id, weaponId: 'test' });
const BODY = (getShell('tin').durability + 20) * DURABILITY_SCALE; // starter body incl. one device

describe('damage routing (§2.5)', () => {
  it('direct hits damage only the module they strike', async () => {
    const w = await makeArena();
    const b = w.getRobot(2)!;
    applyDamage(w, b, 'head', 50, src(1));
    expect(b.modules.head.hp).toBeCloseTo(60 * DURABILITY_SCALE - 50);
    expect(b.modules.body.hp).toBe(BODY);
    expect(w.drainEvents().filter((e) => e.type === 'damage')).toHaveLength(1);
  });

  it('hits on a destroyed non-body module pass to the body at 50%', async () => {
    const w = await makeArena();
    const b = w.getRobot(2)!;
    applyDamage(w, b, 'head', 1000, src(1));
    expect(b.modules.head.destroyed).toBe(true);
    applyDamage(w, b, 'head', 100, src(1));
    expect(b.modules.body.hp).toBe(BODY - 50);
  });

  it('body destroyed = robot destroyed; kill + assist credited; wreck takes no more damage', async () => {
    const w = await makeArena([spec('A', 'red'), spec('C', 'red'), spec('B', 'blue'), spec('D', 'blue')]);
    const b = w.getRobot(3)!;
    applyDamage(w, b, 'head', 10, src(2));
    applyDamage(w, b, 'body', 9999, src(1));
    expect(b.alive).toBe(false);
    expect(w.getRobot(1)!.kills).toBe(1);
    expect(w.getRobot(2)!.assists).toBe(1);
    expect(w.mode.score.red).toBe(1);
    const d = w.drainEvents().find((e) => e.type === 'robotDestroyed');
    expect(d && d.type === 'robotDestroyed' && d.killerId).toBe(1);
    expect(applyDamage(w, b, 'chassis', 10, src(1))).toBe(0);
    expect(w.collidersOf(3).parts.body.isEnabled()).toBe(false);
  });

  it('no friendly fire, no self-damage', async () => {
    const w = await makeArena([spec('A', 'red'), spec('C', 'red'), spec('B', 'blue')]);
    expect(applyDamage(w, w.getRobot(2)!, 'body', 100, src(1))).toBe(0);
    expect(applyDamage(w, w.getRobot(1)!, 'body', 100, src(1))).toBe(0);
  });
});

describe('module destruction effects (§2.5)', () => {
  it('chassis: immobile, jury-rig timer 10 s, then 25% speed; a further chassis hit restarts it', async () => {
    const w = await makeArena();
    place(w, 2, [-44, 0, -5], 90);
    const b = w.getRobot(2)!;
    applyDamage(w, b, 'chassis', 9999, src(1));
    expect(b.modules.chassis.destroyed).toBe(true);
    expect(b.juryRig).toBe(JURY_RIG_TIME);
    expect(speedMultiplier(b)).toBe(0);
    const x0 = b.pos[0];
    run(w, 60 * 5, { 2: { moveY: 1 } });
    expect(b.pos[0]).toBeCloseTo(x0, 1);
    expect(b.juryRig).toBeCloseTo(JURY_RIG_TIME - 5, 1);
    // Hit again while broken: timer restarts, damage passes to the body at 50%
    applyDamage(w, b, 'chassis', 40, src(1));
    expect(b.juryRig).toBe(JURY_RIG_TIME);
    expect(b.modules.body.hp).toBe(BODY - 20);
    w.drainEvents();
    run(w, 60 * JURY_RIG_TIME + 2, { 2: { moveY: 1 } });
    expect(w.drainEvents().some((e) => e.type === 'juryRigged' && e.robotId === 2)).toBe(true);
    expect(b.juryRig).toBe(0);
    expect(speedMultiplier(b)).toBeCloseTo(JURY_RIG_SPEED_MULT);
    run(w, 60, { 2: { moveY: 1 } });
    expect(b.pos[0]).toBeGreaterThan(x0 + 1);
    expect(Math.hypot(b.vel[0], b.vel[2])).toBeCloseTo(11.5 * JURY_RIG_SPEED_MULT, 0);
  });

  it('head: movement reverses on a random axis for the rest of the battle', async () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const w = await makeArena(undefined, seed);
      const b = w.getRobot(2)!;
      applyDamage(w, b, 'head', 9999, src(1));
      expect(['forward', 'strafe', 'both']).toContain(b.reversal);
      expect(w.drainEvents().some((e) => e.type === 'controlsReversed' && e.axis === b.reversal)).toBe(true);
      seen.add(b.reversal);
      w.dispose();
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  it('reversal axis: forward flips W/S, strafe flips A/D, both flips both', async () => {
    const w = await makeArena();
    const b = w.getRobot(2)!;
    b.reversal = 'forward';
    expect(reversedMove(b, 0.5, 1)).toEqual([0.5, -1]);
    b.reversal = 'strafe';
    expect(reversedMove(b, 0.5, 1)).toEqual([-0.5, 1]);
    b.reversal = 'both';
    expect(reversedMove(b, 0.5, 1)).toEqual([-0.5, -1]);
    // In the sim: forward reversed + W = drives backwards
    place(w, 2, [-36, 0, 0], 90); // facing +X
    b.reversal = 'forward';
    run(w, 30, { 2: { moveY: 1 } });
    expect(b.pos[0]).toBeLessThan(-36.5);
  });

  it('weapon: detaches and is lost — no hitbox, cannot fire, takes no splash', async () => {
    const w = await makeArena([spec('A', 'red', fourArm()), spec('B', 'blue')]);
    place(w, 1, [-29, 0, -6], 0);
    const a = w.getRobot(1)!;
    applyDamage(w, a, 'weapon2', 9999, src(2));
    expect(a.modules.weapon2.destroyed).toBe(true);
    expect(a.weapons[2]!.mounted).toBe(false);
    expect(w.collidersOf(1).parts.weapon2.isEnabled()).toBe(false);
    expect(w.collidersOf(1).parts.weapon0.isEnabled()).toBe(true);
    w.drainEvents();
    run(w, 30, { 1: { fireL: true } });
    const shots = w.drainEvents().filter((e) => e.type === 'shot');
    expect(new Set(shots.map((e) => (e.type === 'shot' ? e.weapon : -1)))).toEqual(new Set([0]));
    const box = w.moduleBox(a, 'weapon2').center;
    applySplash(w, box, 3, 100, src(2));
    expect(w.drainEvents().some((e) => e.type === 'damage' && e.slot === 'weapon2')).toBe(false);
  });

  it('empty arms have no hitbox; a robot may have no weapons at all', async () => {
    const w = await makeArena([spec('A', 'red', loadout({ weapons: [null, null] })), spec('B', 'blue')]);
    const a = w.getRobot(1)!;
    expect(a.modules.weapon0.present).toBe(false);
    expect(w.collidersOf(1).parts.weapon0.isEnabled()).toBe(false);
    expect(a.liveModules()).toEqual(['chassis', 'body', 'head']);
  });

  it('a Repair pick-up fixes a broken chassis and head but not a lost weapon', async () => {
    const w = await makeArena();
    const b = w.getRobot(2)!;
    for (const s of ['chassis', 'head', 'weapon0'] as const) applyDamage(w, b, s, 9999, src(1));
    expect(b.reversal).not.toBe('none');
    repairPickup(b);
    expect(b.modules.chassis.destroyed).toBe(false);
    expect(b.modules.chassis.hp).toBeCloseTo(0.25 * b.modules.chassis.max);
    expect(b.juryRig).toBe(0);
    expect(b.reversal).toBe('none');
    expect(b.modules.weapon0.destroyed).toBe(true);
    expect(b.weapons[0]!.mounted).toBe(false);
  });
});

describe('splash (§2.5)', () => {
  it('damages every module in the radius with linear falloff', async () => {
    const w = await makeArena();
    place(w, 2, [-29, 0, 0], 0);
    const b = w.getRobot(2)!;
    const box = w.moduleBox(b, 'body');
    const body = box.center;
    // just inside the body box (its size depends on the shell class since Stage 5)
    applySplash(w, [body[0], body[1], body[2] + box.half[2] * 0.95], 4, 100, src(1));
    expect(b.modules.body.max - b.modules.body.hp).toBeCloseTo(100, 0);
    const hurt = (['chassis', 'head', 'weapon0', 'weapon1'] as const).filter((s) => b.modules[s].hp < b.modules[s].max);
    expect(hurt.length).toBeGreaterThanOrEqual(3);
    for (const s of hurt) expect(b.modules[s].max - b.modules[s].hp).toBeLessThan(100);
  });

  it('is blocked by walls', async () => {
    const w = await makeArena();
    place(w, 2, [-20, 0, -10], 0);
    applySplash(w, [-20, 1, -5.5], 4.5, 100, src(1));
    expect(w.getRobot(2)!.durabilityFraction()).toBe(1);
  });
});
