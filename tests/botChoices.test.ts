// Issue #84: the bot pass's pure decisions — which enemy turret to shoot, when to take a jump
// pad in a fight, how far a fast long-range build kites, and how a bot reacts when the enemy it
// fights disappears under Veil. Each takes only what a player of that team could see.

import { describe, expect, it } from 'vitest';
import { chooseTurret, type TurretView } from '../src/sim/ai/turrets';
import { VeilReaction } from '../src/sim/ai/veil';
import { combatPad, type PadFight } from '../src/sim/ai/padMoves';
import { kiteDistance } from '../src/sim/ai/tactics';

describe('kiteDistance: how far a bot keeps from the enemy it fights', () => {
  it('a bot as fast as its enemy with longer guns stays just outside the enemy guns', () => {
    expect(kiteDistance({ want: 10, myReach: 45, mySpeed: 11, enemyReach: 14, enemySpeed: 11 })).toEqual({ want: 17, kiting: true });
  });

  it('never past 90% of its own reach, and not when its guns barely outreach or it is slower', () => {
    expect(kiteDistance({ want: 10, myReach: 20, mySpeed: 11, enemyReach: 16, enemySpeed: 9 })).toEqual({ want: 18, kiting: true });
    expect(kiteDistance({ want: 10, myReach: 17, mySpeed: 11, enemyReach: 14, enemySpeed: 9 })).toEqual({ want: 10, kiting: false });
    expect(kiteDistance({ want: 10, myReach: 45, mySpeed: 8, enemyReach: 14, enemySpeed: 11 })).toEqual({ want: 10, kiting: false });
  });

  it('keeps its own fighting distance when that is already outside the enemy guns', () => {
    expect(kiteDistance({ want: 30, myReach: 45, mySpeed: 11, enemyReach: 14, enemySpeed: 11 })).toEqual({ want: 30, kiting: false });
  });
});

describe('combatPad: whether a bot in a fight takes a nearby jump pad', () => {
  // A pad 5 m away that lands on a 3 m roof 10 m past it.
  const fight = (o: Partial<PadFight> = {}): PadFight => ({
    me: [0, 0, 0],
    target: [25, 0, 0],
    pads: [{ index: 0, entry: [5, 0, 0], exit: [12, 3, 6] }],
    pref: 18,
    maxRange: 30,
    hurt: false,
    sees: () => true,
    ...o,
  });

  it('takes a pad onto high ground that keeps the target in reach and in sight', () => {
    expect(combatPad(fight())).toBe(0);
  });

  it('leaves a pad too far to drive to, on another floor, landing out of sight or out of reach', () => {
    expect(combatPad(fight({ pads: [{ index: 0, entry: [0, 0, 12], exit: [12, 3, 6] }] }))).toBeNull();
    expect(combatPad(fight({ pads: [{ index: 0, entry: [5, 3, 0], exit: [12, 6, 6] }] }))).toBeNull();
    expect(combatPad(fight({ sees: () => false }))).toBeNull();
    expect(combatPad(fight({ maxRange: 20, pads: [{ index: 0, entry: [5, 0, 0], exit: [-2, 3, 10] }] }))).toBeNull();
  });

  it('when hurt, takes a pad that lands well away from the target, and not one toward it', () => {
    expect(combatPad(fight({ hurt: true, pads: [{ index: 2, entry: [-4, 0, 0], exit: [-20, 0, 0] }] }))).toBe(2);
    expect(combatPad(fight({ hurt: true }))).toBeNull();
  });

  it('closes in across a gap on a target well beyond its fighting distance', () => {
    expect(combatPad(fight({ pref: 8, target: [40, 0, 0], pads: [{ index: 1, entry: [4, 0, 0], exit: [24, 0, 0] }] }))).toBe(1);
    // Already at its fighting distance: no reason to jump.
    expect(combatPad(fight({ pref: 18, target: [20, 0, 0], pads: [{ index: 1, entry: [4, 0, 0], exit: [12, 0, 0] }] }))).toBeNull();
  });
});

describe('VeilReaction: an enemy the bot fought vanishes under Veil', () => {
  it('shoots where it vanished for a moment, then searches there, then forgets it; a Ping is wanted early on', () => {
    const v = new VeilReaction();
    expect(v.now(10)).toBeNull();
    v.vanished(4, [3, 0, 5], 10);
    expect(v.now(10.3)).toEqual({ spot: [3, 0, 5], spray: true, ping: true });
    expect(v.now(11.5)).toMatchObject({ spray: false, ping: true });
    expect(v.now(13.5)).toMatchObject({ spray: false, ping: false });
    expect(v.now(14.5)).toBeNull();
  });

  it('stops once that enemy is found again (seen, on the radar, or dead), not for another one', () => {
    const v = new VeilReaction();
    v.vanished(4, [3, 0, 5], 10);
    v.found(5);
    expect(v.now(10.5)).not.toBeNull();
    v.found(4);
    expect(v.now(10.5)).toBeNull();
  });
});

const turret = (o: Partial<TurretView> = {}): TurretView => ({ id: 1, dist: 15, hp: 600, lifeLeft: 14, inSight: true, aimsAtMe: false, ...o });

describe('chooseTurret: which enemy turret a bot shoots', () => {
  it('shoots a turret in sight and range when no enemy robot is in reach', () => {
    expect(chooseTurret({ turrets: [turret({ id: 7 })], myDps: 120, myRange: 40, robotInRange: null })).toBe(7);
  });

  it('leaves a turret it cannot see, cannot reach, or cannot break before it expires', () => {
    const base = { myDps: 120, myRange: 40, robotInRange: null };
    expect(chooseTurret({ ...base, turrets: [turret({ inSight: false })] })).toBeNull();
    expect(chooseTurret({ ...base, turrets: [turret({ dist: 45 })] })).toBeNull();
    // 600 hp at 120 dps is 5 s of fire: not worth it with 4 s of life left.
    expect(chooseTurret({ ...base, turrets: [turret({ lifeLeft: 4 })] })).toBeNull();
  });

  it('keeps fighting the enemy robot in reach, and only finishes a turret shooting it that breaks within 2 s', () => {
    const fight = { myDps: 120, myRange: 40, robotInRange: { dist: 20 } };
    expect(chooseTurret({ ...fight, turrets: [turret({ dist: 12 })] })).toBeNull();
    expect(chooseTurret({ ...fight, turrets: [turret({ dist: 30, aimsAtMe: true })] })).toBeNull();
    // A full turret takes 5 s of fire, while the robot keeps shooting: the robot first, even with the turret nearer.
    expect(chooseTurret({ ...fight, turrets: [turret({ dist: 12, aimsAtMe: true })] })).toBeNull();
    // Nearly broken (1.25 s of fire): finish it, even farther than the robot.
    expect(chooseTurret({ ...fight, turrets: [turret({ id: 4, dist: 30, hp: 150, aimsAtMe: true })] })).toBe(4);
  });

  it('of several, shoots the one shooting it first, then the quickest to break', () => {
    const base = { myDps: 120, myRange: 40, robotInRange: null };
    expect(chooseTurret({ ...base, turrets: [turret({ id: 1, dist: 10 }), turret({ id: 2, dist: 25, aimsAtMe: true })] })).toBe(2);
    expect(chooseTurret({ ...base, turrets: [turret({ id: 1, hp: 600 }), turret({ id: 2, hp: 200 })] })).toBe(2);
  });
});
