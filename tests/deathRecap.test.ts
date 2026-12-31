// Issue #80: the death recap the local player sees after being destroyed. DamageLog keeps the
// local robot's incoming damage in a per-match ring buffer (clamped to what each hit really took);
// buildDeathRecap turns it into the card's model: killer, weapon, killer durability, damage by
// source and weapon in the last 10 s, the order modules broke, and one tip.
import { describe, expect, it } from 'vitest';
import { buildDeathRecap, DamageLog, RECAP_WINDOW, type RecapRobot, type RecapVictim } from '../src/client/match/deathRecap';
import { dirToYawPitch, sub } from '../src/shared/math';
import type { SimEvent } from '../src/sim/events';
import { aimOrigin } from '../src/sim/weapons/common';
import { MODULE_SLOTS, type ModuleSlot, type RobotId, type Team } from '../src/shared/types';
import { fourArm, loadout, makeArena, place, run, spec, wm } from './helpers';

const ME = 1;

function victim(hp: Partial<Record<ModuleSlot, number>> = {}): RecapVictim {
  const full: Record<ModuleSlot, number> = { chassis: 100, body: 200, head: 60, weapon0: 50, weapon1: 50, weapon2: 0, weapon3: 0, ...hp };
  const modules = {} as RecapVictim['modules'];
  for (const [s, v] of Object.entries(full)) modules[s as ModuleSlot] = { hp: v, max: v };
  return {
    id: ME,
    modules,
    loadout: { weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, { mechanism: 'grip', barrels: ['thumper'] }, null, null] },
  };
}

function robot(id: RobotId, name: string, team: Team, durability = 1, alive = true): RecapRobot {
  return { id, name, team, alive, durabilityFraction: () => durability, loadout: { chassis: { frame: 'stilt' } } };
}

const ROBOTS = new Map<RobotId, RecapRobot>([
  [2, robot(2, 'Rusty', 'blue', 0.42)],
  [3, robot(3, 'Bolt', 'blue', 0.9)],
  [4, robot(4, 'Spanner', 'blue', 0.7)],
]);
const lookup = (id: RobotId) => ROBOTS.get(id);

const dmg = (slot: ModuleSlot, amount: number, sourceId: RobotId | null, weaponId: string): SimEvent => ({ type: 'damage', targetId: ME, slot, amount, sourceId, weaponId, pos: [0, 0, 0], splash: false });
const broke = (slot: ModuleSlot): SimEvent => ({ type: 'moduleDestroyed', robotId: ME, slot, pos: [0, 0, 0] });
const death = (killerId: RobotId | null, weaponId: string) => ({ type: 'robotDestroyed' as const, robotId: ME, killerId, assistIds: [], pos: [0, 0, 0] as [number, number, number], weaponId });

describe('death recap in a scripted headless death (issue #80)', () => {
  it('names the real killer and weapon, and the list sums to the durability the robot lost (±1)', async () => {
    // Bravo (four arms: Hammerdrills left, Pepper scatterguns right) shoots Alpha dead
    // from 10 m. Alpha comes in worn from earlier battles (no repairs between battles), so it falls
    // inside the recap's 10 s window.
    const bravo = fourArm([wm('clamp', 'hammer'), wm('clamp', 'pepper'), wm('clamp', 'hammer'), wm('clamp', 'pepper')]);
    const worn = { body: 0.5, head: 0.6, chassis: 0.6, weapon0: 0.6, weapon1: 0.6 };
    const w = await makeArena([spec('Alpha', 'red', loadout(), { condition: worn }), spec('Bravo', 'blue', bravo)]);
    place(w, 1, [-30, 0, -20], 180);
    place(w, 2, [-30 - 1.15, 0, -30], 0);
    const me = w.getRobot(ME)!;
    const before = MODULE_SLOTS.reduce((s, m) => s + me.modules[m].hp, 0);
    const log = new DamageLog();
    log.reset(me);
    let killedBy: SimEvent | undefined;
    const start = w.time;
    for (let i = 0; i < 60 * 30 && me.alive; i++) {
      // crosshair on Alpha's body, so every gun converges on it (the scatterguns fire fixed patterns, issue #142)
      const yp = dirToYawPitch(sub(w.moduleBox(me, 'body').center, aimOrigin(w, w.getRobot(2)!)));
      run(w, 1, { 2: { fireL: true, fireR: true, aimYaw: yp.yaw, aimPitch: yp.pitch } });
      const events = w.drainEvents();
      log.feed(events, w.time);
      killedBy ??= events.find((e) => e.type === 'robotDestroyed' && e.robotId === ME);
    }
    expect(me.alive).toBe(false);
    expect(w.time - start).toBeLessThan(RECAP_WINDOW); // so every hit is inside the recap window
    const lost = before - MODULE_SLOTS.reduce((s, m) => s + me.modules[m].hp, 0);
    const e = killedBy as Extract<SimEvent, { type: 'robotDestroyed' }>;
    const r = buildDeathRecap(log, e, w.time, (id) => w.getRobot(id));
    expect(r.killer?.name).toBe('Bravo');
    expect(['hammer', 'pepper']).toContain(r.weapon.id);
    expect(r.weapon.name).toBe(e.weaponId === 'hammer' ? 'Hammerdrill' : 'Pepper');
    expect(r.damage.map((d) => d.weapon).sort()).toEqual(['Hammerdrill', 'Pepper']);
    expect(Math.abs(r.damage.reduce((s, d) => s + d.amount, 0) - lost)).toBeLessThanOrEqual(1);
    expect(r.broke.at(-1)).toBe('Body');
  });
});

describe('death recap (issue #80)', () => {
  it('names the killer, the weapon that finished the robot and the killer’s durability', () => {
    const log = new DamageLog();
    const v = victim();
    log.reset(v);
    log.feed([dmg('body', 120, 3, 'rivet')], 1);
    log.feed([dmg('body', 80, 2, 'thumper'), broke('body')], 2);
    const r = buildDeathRecap(log, death(2, 'thumper'), 2, lookup);
    expect(r.killer).toEqual({ id: 2, name: 'Rusty', team: 'blue', durability: 0.42, frame: 'Stilt' });
    expect(r.weapon).toEqual({ id: 'thumper', name: 'Thumper' });
  });

  it('groups the last 10 s of damage by source and weapon, biggest first, counting only what each hit took', () => {
    const log = new DamageLog();
    const v = victim();
    log.reset(v);
    log.feed([dmg('head', 30, 4, 'rivet')], 0.5); // older than 10 s at death: left out
    log.feed([dmg('body', 40, 3, 'rivet'), dmg('body', 40, 3, 'rivet')], 5);
    log.feed([dmg('head', 25, 2, 'thumper')], 6);
    log.feed([dmg('weapon0', 70, 2, 'thumper')], 7); // 50 HP left: 50 counted
    log.feed([dmg('body', 300, 2, 'thumper'), broke('body')], 11); // 120 HP left: 120 counted
    const r = buildDeathRecap(log, death(2, 'thumper'), 11, lookup);
    expect(r.damage).toEqual([
      { sourceId: 2, source: 'Rusty', team: 'blue', weaponId: 'thumper', weapon: 'Thumper', amount: 195 },
      { sourceId: 3, source: 'Bolt', team: 'blue', weaponId: 'rivet', weapon: 'Rivet', amount: 80 },
    ]);
    expect(r.total).toBe(275);
  });

  it('counts a Repair pick-up by its rule (+25% of body, chassis and head)', () => {
    const log = new DamageLog();
    log.reset(victim());
    log.feed([dmg('body', 150, 2, 'rivet')], 1); // body 200 → 50
    const repaired: SimEvent = { type: 'robotRepaired', robotId: ME, fixed: [], pos: [0, 0, 0] };
    log.feed([repaired], 2);
    log.feed([dmg('body', 300, 2, 'rivet'), broke('body')], 3); // +25% of 200: body 100 → 0
    expect(buildDeathRecap(log, death(2, 'rivet'), 3, lookup).total).toBe(250);
  });

  it('lists the modules in the order they broke, weapons by side and barrel', () => {
    const log = new DamageLog();
    const v = victim();
    log.reset(v);
    log.feed([dmg('weapon0', 60, 2, 'rivet'), broke('weapon0')], 1);
    log.feed([dmg('head', 70, 2, 'rivet'), broke('head'), dmg('weapon1', 60, 2, 'rivet'), broke('weapon1')], 2);
    log.feed([dmg('body', 300, 2, 'rivet'), broke('body')], 3);
    expect(buildDeathRecap(log, death(2, 'rivet'), 3, lookup).broke).toEqual(['Left Rivet', 'Head', 'Right Thumper', 'Body']);
  });

  it('starts every match with an empty log', () => {
    const log = new DamageLog();
    const v = victim();
    log.reset(v);
    log.feed([dmg('head', 70, 2, 'rivet'), broke('head')], 1);
    log.reset(victim());
    log.feed([dmg('body', 300, 3, 'rivet'), broke('body')], 2);
    const r = buildDeathRecap(log, death(3, 'rivet'), 2, lookup);
    expect(r.broke).toEqual(['Body']);
    expect(r.damage.map((d) => d.source)).toEqual(['Bolt']);
  });

  describe('tip', () => {
    const tipFor = (feeds: SimEvent[], killerId: RobotId | null, weaponId: string): string => {
      const log = new DamageLog();
      const v = victim();
      log.reset(v);
      log.feed(feeds, 1);
      return buildDeathRecap(log, death(killerId, weaponId), 2, lookup).tip;
    };

    it('follows the weapon that finished the robot', () => {
      expect(tipFor([dmg('body', 300, 2, 'thumper')], 2, 'thumper')).toBe('Their Thumper lobs over cover: keep moving.');
      expect(tipFor([dmg('body', 300, 2, 'furnace')], 2, 'furnace')).toBe('Furnace only reaches a few metres: keep your distance.');
      expect(tipFor([dmg('body', 300, 2, 'mine')], 2, 'mine')).toBe('Mines bury themselves on busy paths: vary your route.');
      expect(tipFor([dmg('body', 300, 2, 'pal')], 2, 'pal')).toBe('Turrets guard one spot: take them out from range or go around.');
    });

    it('says when several robots focused you, whatever finished you', () => {
      expect(tipFor([dmg('head', 10, 3, 'rivet'), dmg('chassis', 10, 4, 'rivet'), dmg('body', 300, 2, 'thumper')], 2, 'thumper')).toBe('3 robots focused you: stay close to your team.');
    });

    it('has a general tip when nothing more specific fits', () => {
      expect(tipFor([dmg('chassis', 12, null, 'hazard'), dmg('body', 300, null, 'prop:barrel')], null, 'prop:barrel')).toBe('Watch your footing: hazards and exploding props hurt anyone nearby.');
    });
  });

  it('names damage with no robot behind it after what did it', () => {
    const log = new DamageLog();
    const v = victim();
    log.reset(v);
    log.feed([dmg('chassis', 12, null, 'hazard'), dmg('body', 30, null, 'prop:barrel')], 1);
    const r = buildDeathRecap(log, death(null, 'prop:barrel'), 2, lookup);
    expect(r.killer).toBeNull();
    expect(r.weapon.name).toBe('Exploding barrel');
    expect(r.damage).toEqual([
      { sourceId: null, source: 'The arena', team: null, weaponId: 'prop:barrel', weapon: 'Exploding barrel', amount: 30 },
      { sourceId: null, source: 'The arena', team: null, weaponId: 'hazard', weapon: 'Hazard ground', amount: 12 },
    ]);
  });
});
