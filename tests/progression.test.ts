// Issue #81: what every player level gives (src/shared/progression.ts), part mastery tiers, and
// the rules that make the level rewards real (free platforms, reward paints) through applyOp —
// the same op the server applies to a pilot account.
import { describe, expect, it } from 'vitest';
import * as M from '../src/client/profile/model';
import { applyOp } from '../src/client/profile/ops';
import { capStarterImport } from '../src/client/profile/starterImport';
import { xpForLevel } from '../src/shared/economy';
import * as P from '../src/shared/progression';

const atLevel = (level: number): M.ProfileData => {
  const p = M.defaultProfile();
  p.xp = xpForLevel(level);
  p.credits = 100_000;
  return p;
};

describe('level rewards (issue #81)', () => {
  it('every level from 2 to 30 lists at least one reward', () => {
    for (let level = 2; level <= 30; level++) expect(P.levelRewards(level).length, `level ${level}`).toBeGreaterThan(0);
    expect(P.levelRewards(1)).toEqual([]);
    expect(P.levelRewards(31)).toEqual([]);
  });

  it('levels 2–18 list the parts the Store unlocks there; even levels to 20 open an upgrade level', () => {
    expect(P.levelRewards(2)).toContainEqual({ kind: 'parts', parts: ['visor', 'pepper'] });
    expect(P.levelRewards(18)).toContainEqual({ kind: 'parts', parts: ['sunbeam'] });
    expect(P.levelRewards(4)).toContainEqual({ kind: 'upgrade', level: 2 });
    expect(P.levelRewards(20)).toContainEqual({ kind: 'upgrade', level: 10 });
    expect(P.levelRewards(3).some((r) => r.kind === 'upgrade')).toBe(false);
  });

  it('every level from 19 to 30 grants a cosmetic or a convenience, all earned by play', () => {
    for (let level = 19; level <= 30; level++) {
      const kinds = P.levelRewards(level).map((r) => r.kind);
      expect(kinds.some((k) => k === 'title' || k === 'paint' || k === 'platform'), `level ${level}`).toBe(true);
    }
  });

  it('a pilot shows the highest title their level has reached, none before level 20', () => {
    expect(P.pilotTitle(1)).toBeNull();
    expect(P.pilotTitle(19)).toBeNull();
    expect(P.pilotTitle(20)).toBe('Yard Veteran');
    expect(P.pilotTitle(22)).toBe('Yard Veteran');
    expect(P.pilotTitle(23)).toBe('Bolt Baron');
    expect(P.pilotTitle(30)).toBe('Legend of the Yard');
  });

  it('free platforms: one each at levels 21, 25 and 29', () => {
    expect([1, 20, 21, 24, 25, 28, 29, 30].map(P.freePlatforms)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('reward paints unlock with their level; the starter palette needs none', () => {
    expect(P.rewardPaint('#c9a13b')?.level).toBe(19);
    expect(P.rewardPaint('#C9A13B')?.level).toBe(19);
    expect(P.rewardPaint('#3f8fd8')).toBeUndefined();
    expect(P.REWARD_PAINTS.map((x) => [x.name, x.level])).toEqual([['Brass', 19], ['Copper', 22], ['Midnight', 26], ['Gold', 30]]);
  });

  it('names each reward in a few words for the level-up chip', () => {
    expect(P.rewardsBetween(1, 2).map(P.rewardShortText)).toEqual(['New: Visor, Pepper', 'Upgrades to 1']);
    expect(P.levelRewards(30).map(P.rewardShortText)).toEqual(['Title: Legend of the Yard', 'Gold paint']);
    expect(P.rewardShortText({ kind: 'platform' })).toBe('Free platform');
  });

  it('describes each reward in a short line for the level-up panel', () => {
    expect(P.rewardText({ kind: 'parts', parts: ['visor', 'pepper'] })).toBe('New in the Store: Visor, Pepper');
    expect(P.rewardText({ kind: 'upgrade', level: 10 })).toBe('Upgrades up to level 10');
    expect(P.rewardText({ kind: 'platform' })).toBe('A free assembly platform (or the next one a price step cheaper)');
    expect(P.rewardText({ kind: 'title', name: 'Bolt Baron' })).toBe('Pilot title: Bolt Baron');
    expect(P.rewardText({ kind: 'paint', name: 'Gold', color: '#e2b33c' })).toBe('Paint: Gold');
  });
});

describe('level rewards through the shared rules (what the server applies)', () => {
  it('a platform earned by level is free; the next one costs what it did', () => {
    const p = atLevel(21);
    expect(M.nextSlotPrice(p)).toBe(0);
    const r = applyOp(p, { op: 'buySlot' });
    expect(r.ok).toBe(true);
    expect(p.credits).toBe(100_000);
    expect(p.robots).toHaveLength(4);
    expect(M.nextSlotPrice(p)).toBe(2000);
    expect(M.nextSlotPrice(atLevel(20))).toBe(2000);
  });

  it('a reward paint is refused below its level and accepted from it', () => {
    const low = atLevel(18);
    expect(applyOp(low, { op: 'paint', slot: 0, key: 'all', color: '#c9a13b' })).toEqual({ ok: false, error: 'Brass paint unlocks at level 19' });
    expect(low.robots[0]!.paint).toEqual({});
    const high = atLevel(19);
    expect(applyOp(high, { op: 'paint', slot: 0, key: 'all', color: '#c9a13b' }).ok).toBe(true);
    expect(high.robots[0]!.paint).toEqual({ all: '#c9a13b' });
    expect(applyOp(low, { op: 'paint', slot: 0, key: 'all', color: '#3f8fd8' }).ok).toBe(true);
  });
});

describe('part mastery (issue #81)', () => {
  const battle = (o: Partial<M.BattleResult> = {}): M.BattleResult => ({ outcome: 'loss', damage: 1500.6, kills: 0, died: true, objectiveActions: 0, shotsFired: 10, shotsHit: 2, durationSec: 100, rank: 1, seed: 3, ...o });

  it('every battle counts once for each different part on the robot that fought, with the damage it dealt', () => {
    const p = M.defaultProfile(); // Patch: scoot, stocker, tin, cell, bucket, 2× grip + rivet, mine
    M.applyBattleResult(p, 0, battle());
    M.applyBattleResult(p, 0, battle({ damage: 500 }));
    expect(Object.keys(p.mastery).sort()).toEqual(['bucket', 'cell', 'grip', 'mine', 'rivet', 'scoot', 'stocker', 'tin']);
    expect(p.mastery.grip).toEqual({ battles: 2, damage: 2001 });
    expect(p.mastery.scoot).toEqual({ battles: 2, damage: 2001 });
    // A reward for no platform (the server could not find the flown robot) counts for no part.
    M.applyBattleResult(p, -1, battle());
    expect(p.mastery.grip!.battles).toBe(2);
  });

  it('three tiers, each needing both battles and damage; tier 3 is mastered', () => {
    expect(P.MASTERY_TIERS).toEqual([
      { battles: 10, damage: 10_000 },
      { battles: 30, damage: 40_000 },
      { battles: 75, damage: 120_000 },
    ]);
    expect(P.masteryTier(undefined)).toBe(0);
    expect(P.masteryTier({ battles: 9, damage: 1e9 })).toBe(0);
    expect(P.masteryTier({ battles: 10, damage: 10_000 })).toBe(1);
    expect(P.masteryTier({ battles: 500, damage: 39_999 })).toBe(1);
    expect(P.masteryTier({ battles: 75, damage: 120_000 })).toBe(3);
    expect(P.MASTERED_TIER).toBe(3);
  });

  it('mastery survives a save and an account sync; damaged counters are repaired', () => {
    const p = M.defaultProfile();
    M.applyBattleResult(p, 0, battle());
    const q = M.normalizeProfile(JSON.parse(JSON.stringify(p)));
    expect(q.mastery).toEqual(p.mastery);
    const synced = JSON.parse(JSON.stringify(M.syncedProfile(p)));
    expect(M.mergeSynced(M.defaultProfile(), synced)!.mastery).toEqual(p.mastery);
    const bad = JSON.parse(JSON.stringify(p));
    bad.mastery = { grip: { battles: -3, damage: 'x' }, nope: { battles: 4, damage: 4 }, tin: 7, scoot: { battles: 2.6, damage: 10.4 } };
    expect(M.normalizeProfile(bad).mastery).toEqual({ grip: { battles: 0, damage: 0 }, scoot: { battles: 2, damage: 10 } });
  });

  it("a guest's mastery is capped at the starter import's battles (20) and their strong damage (2,000 each)", () => {
    const guest = M.defaultProfile();
    guest.mastery = { grip: { battles: 500, damage: 9_000_000 }, rivet: { battles: 4, damage: 3000 }, sunbeam: { battles: 30, damage: 50_000 } };
    const r = capStarterImport(guest);
    expect(r.capped).toBe(true);
    // sunbeam unlocks at level 18, above what an import may reach (14): dropped like the part itself.
    expect(r.profile.mastery).toEqual({ grip: { battles: 20, damage: 40_000 }, rivet: { battles: 4, damage: 3000 } });
    const small = M.defaultProfile();
    small.mastery = { rivet: { battles: 4, damage: 3000 } };
    expect(capStarterImport(small)).toMatchObject({ capped: false, profile: { mastery: { rivet: { battles: 4, damage: 3000 } } } });
  });
});
