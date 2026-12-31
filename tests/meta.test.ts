// Daily missions, achievements and the post-match crate (src/client/profile/meta.ts, Stage 7).
import { describe, expect, it } from 'vitest';
import * as Meta from '../src/client/profile/meta';
import { xpForLevel } from '../src/shared/economy';
import * as M from '../src/client/profile/model';
import { BattleTally } from '../src/sim/tally';
import { holdPinned, holdWorld } from './holdYard';

const battle = (o: Partial<M.BattleResult> = {}): M.BattleResult => ({
  outcome: 'win', damage: 1200, kills: 2, died: false, objectiveActions: 0, shotsFired: 60, shotsHit: 30,
  durationSec: 150, rank: 1, seed: 42, mode: 'tdm',
  modulesDestroyed: 4, pickups: 1, deviceUses: 2, day: '2026-11-11', ...o,
});

describe('meta: daily missions', () => {
  it('fresh profile has an empty meta block; the first day picks 3 distinct missions', () => {
    const p = M.defaultProfile();
    expect(p.meta).toEqual(Meta.emptyMeta());
    expect(Meta.ensureDay(p, '2026-11-11')).toEqual({ paid: null });
    expect(p.meta.missions).toHaveLength(3);
    expect(new Set(p.meta.missions.map((m) => m.id)).size).toBe(3);
    expect(Meta.ensureDay(p, '2026-11-11')).toBeNull(); // same day: nothing changes
  });

  it('the pool has at least 18 missions; the same day always gives the same three', () => {
    expect(Meta.MISSION_POOL.length).toBeGreaterThanOrEqual(18);
    const a = M.defaultProfile();
    const b = M.defaultProfile();
    Meta.ensureDay(a, '2026-12-01');
    Meta.ensureDay(b, '2026-12-01');
    expect(a.meta.missions).toEqual(b.meta.missions);
    // Different days differ at least sometimes.
    const days = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((d) => Meta.pickMissions(a, d).join());
    expect(new Set(days).size).toBeGreaterThan(1);
  });

  it('class missions are only offered for classes the player fields', () => {
    const p = M.defaultProfile(); // Patch: a light Scoot
    for (let d = 1; d <= 28; d++) {
      const ids = Meta.pickMissions(p, `2027-02-${String(d).padStart(2, '0')}`);
      expect(ids).not.toContain('heavy2');
      expect(ids).not.toContain('medium2');
    }
  });

  it('battles advance missions; claiming pays once', () => {
    const p = M.defaultProfile();
    Meta.ensureDay(p, '2026-11-11');
    p.meta.missions = [{ id: 'play3', progress: 0, claimed: false }, { id: 'mods6', progress: 0, claimed: false }, { id: 'wintdm', progress: 0, claimed: false }];
    const sum = M.applyBattleResult(p, 0, battle());
    expect(sum.missions.map((l) => l.after)).toEqual([1, 4, 1]);
    expect(sum.missions[2]!.justDone).toBe(true);
    expect(Meta.claimMission(p, 0)).toBe('Not finished yet');
    const credits = p.credits;
    const r = Meta.claimMission(p, 2) as Meta.Reward;
    expect(typeof r).toBe('object');
    expect(p.credits).toBe(credits + r.credits);
    expect(r.xp).toBe(Meta.missionDef('wintdm')!.reward.xp);
    expect(p.xp).toBeGreaterThanOrEqual(r.xp);
    expect(Meta.claimMission(p, 2)).toBe('Already claimed');
    expect(p.credits).toBe(credits + r.credits);
    // A claimed mission stops counting; progress never exceeds the target.
    M.applyBattleResult(p, 0, battle({ modulesDestroyed: 10 }));
    expect(p.meta.missions[1]!.progress).toBe(6);
  });

  it('one free re-roll a day: swaps an unclaimed mission, resets on the next day', () => {
    const p = M.defaultProfile();
    Meta.ensureDay(p, '2026-11-11');
    const before = p.meta.missions.map((m) => m.id);
    expect(Meta.rerollMission(p, 1)).toBeNull();
    expect(p.meta.missions[1]!.id).not.toBe(before[1]);
    expect(before).not.toContain(p.meta.missions[1]!.id);
    expect(p.meta.missions[1]!.progress).toBe(0);
    expect(Meta.rerollMission(p, 0)).toMatch(/used/);
    Meta.ensureDay(p, '2026-11-12');
    expect(p.meta.rerolled).toBe(false);
    expect(Meta.rerollMission(p, 0)).toBeNull();
  });

  it('day rollover pays finished-but-unclaimed missions and drops unfinished ones', () => {
    const p = M.defaultProfile();
    Meta.ensureDay(p, '2026-11-11');
    p.meta.missions = [{ id: 'play3', progress: 3, claimed: false }, { id: 'wins2', progress: 1, claimed: false }, { id: 'pickups3', progress: 3, claimed: true }];
    const credits = p.credits;
    const roll = Meta.ensureDay(p, '2026-11-12')!;
    expect(roll.paid!.credits).toBe(Meta.missionDef('play3')!.reward.credits);
    expect(p.credits).toBe(credits + roll.paid!.credits);
    expect(p.meta.day).toBe('2026-11-12');
    expect(p.meta.missions.every((m) => m.progress === 0 && !m.claimed)).toBe(true);
  });

  it('a battle applied on a new day rolls the missions over first', () => {
    const p = M.defaultProfile();
    Meta.ensureDay(p, '2026-11-11');
    M.applyBattleResult(p, 0, battle({ day: '2026-11-13' }));
    expect(p.meta.day).toBe('2026-11-13');
  });
});

describe('meta: crate', () => {
  it('only battles that reach the results screen roll a crate; opening pays once', () => {
    const p = M.defaultProfile();
    expect(M.applyBattleResult(p, 0, battle()).crate).toBeNull();
    const sum = M.applyBattleResult(p, 0, battle({ crate: true, outcome: 'loss' }));
    expect(sum.crate).not.toBeNull();
    expect(p.meta.crate).toEqual(sum.crate);
    const credits = p.credits;
    const r = Meta.openCrate(p)!;
    expect(r.credits).toBeGreaterThan(0);
    expect(p.credits).toBe(credits + r.credits);
    expect(Meta.openCrate(p)).toBeNull();
    expect(p.meta.counters.crates).toBe(1);
  });

  it('a new crate opens an older unopened one first (never lost)', () => {
    const p = M.defaultProfile();
    M.applyBattleResult(p, 0, battle({ crate: true, seed: 1 }));
    const c1 = p.meta.crate!;
    const credits = p.credits;
    M.applyBattleResult(p, 0, battle({ crate: true, seed: 2 }));
    expect(p.meta.counters.crates).toBe(1);
    expect(p.credits).toBeGreaterThanOrEqual(credits + c1.reward.credits);
  });

  it('crates scale modestly with level and outcome', () => {
    const lo = Meta.rollCrate(1, 'loss', 9);
    const hi = Meta.rollCrate(30, 'win', 9);
    expect(hi.reward.credits).toBeGreaterThan(lo.reward.credits);
    expect(hi.reward.credits).toBeLessThanOrEqual(150);
    expect(lo.reward.xp).toBe(0);
  });
});

describe('meta: achievements', () => {
  it('at least 24 in three tiers covering building, fighting and progress', () => {
    expect(Meta.ACHIEVEMENTS.length).toBeGreaterThanOrEqual(24);
    expect(new Set(Meta.ACHIEVEMENTS.map((a) => a.tier))).toEqual(new Set(['bronze', 'silver', 'gold']));
    expect(new Set(Meta.ACHIEVEMENTS.map((a) => a.group))).toEqual(new Set(['build', 'fight', 'progress']));
    expect(new Set(Meta.ACHIEVEMENTS.map((a) => a.id)).size).toBe(Meta.ACHIEVEMENTS.length);
  });

  it('unlock from the profile; claim pays once', () => {
    const p = M.defaultProfile();
    expect(Meta.claimAchievement(p, 'feat3k')).toBe('Not unlocked yet');
    M.applyBattleResult(p, 0, battle({ kills: 3 }));
    const v = Meta.achievementViews(p).find((a) => a.def.id === 'feat3k')!;
    expect(v.unlocked && !v.claimed).toBe(true);
    expect(Meta.claimableCount(p)).toBeGreaterThan(0);
    const credits = p.credits;
    const r = Meta.claimAchievement(p, 'feat3k') as Meta.Reward;
    expect(p.credits).toBe(credits + r.credits);
    expect(Meta.claimAchievement(p, 'feat3k')).toBe('Already claimed');
    // Flawless win and assembling a module are tracked as lifetime counters.
    expect(p.meta.counters.survivedWins).toBe(1);
    expect(Meta.achievementViews(p).find((a) => a.def.id === 'flawless')!.unlocked).toBe(true);
  });

  it('claim all pays every unlocked achievement at once and returns the total', () => {
    const p = M.defaultProfile();
    p.xp = xpForLevel(10); // unlocks Rookie (level 5, bronze) and Regular (level 10, silver)
    const credits = p.credits;
    const all = Meta.claimAllAchievements(p);
    // bronze 10 credits + 40 XP, silver 40 credits + 80 XP + 1 component
    expect(all.count).toBe(2);
    expect(all.reward.credits).toBe(50);
    expect(all.reward.xp).toBe(120);
    expect(Object.values(all.reward.components).reduce((a, b) => a + (b ?? 0), 0)).toBe(1);
    expect(p.credits).toBe(credits + 50);
    expect(Meta.claimAllAchievements(p).count).toBe(0);
  });

  it('the overview counts tiers, totals the rewards waiting and finds the closest ones', () => {
    const p = M.defaultProfile(); // Patch: 10 parts, rank 1
    p.xp = xpForLevel(10);
    const o = Meta.achievementOverview(p);
    expect(o.unlocked).toBe(2);
    expect(o.total).toBe(42);
    expect(o.tiers).toEqual({ bronze: { unlocked: 1, total: 15 }, silver: { unlocked: 1, total: 16 }, gold: { unlocked: 0, total: 11 } });
    expect(o.waiting).toEqual({ count: 2, credits: 50, xp: 120, components: 1 });
    // 3 of 5 platforms (60%), then the 50% ties in catalog order: 10 of 20 parts, 2 of 4 weapons
    expect(o.nearest.map((v) => v.def.id)).toEqual(['platforms5', 'parts20', 'guns4']);
  });

  it('the rich profile unlocks building and level achievements', () => {
    const p = M.richProfile();
    const ids = Meta.achievementViews(p).filter((a) => a.unlocked).map((a) => a.def.id);
    expect(ids).toEqual(expect.arrayContaining(['parts100', 'guns4', 'level30', 'upgrade1']));
  });
});

describe('meta: King of the Yard goals (issue #81)', () => {
  /** A scripted hold match: robot 1 (red) stands alone on the point for `seconds`, then red wins. */
  async function holdBattle(seconds: number): Promise<M.BattleResult> {
    const w = await holdWorld();
    const t = new BattleTally();
    holdPinned(w, seconds, { 1: [2, 0, 0] });
    t.feed(w.drainEvents(), 1);
    w.dispose();
    return battle({ mode: 'hold', outcome: 'win', pointSeconds: t.pointSeconds, pointScore: t.pointScore, pointCaptures: t.pointCaptures });
  }

  it('the pool offers the three hold missions; they progress from a scripted hold match', async () => {
    for (const id of ['winhold', 'onpoint30', 'holdpts20']) expect(Meta.missionDef(id), id).toBeDefined();
    const p = M.defaultProfile();
    Meta.ensureDay(p, '2026-11-11');
    p.meta.missions = ['winhold', 'onpoint30', 'holdpts20'].map((id) => ({ id, progress: 0, claimed: false }));
    const sum = M.applyBattleResult(p, 0, await holdBattle(25));
    expect(sum.missions.map((l) => [l.text, l.after, l.target, l.justDone])).toEqual([
      ['Win a King of the Yard', 1, 1, true],
      ['Hold the point for 30 s', 25, 30, false],
      ['Score 20 points on the point', 20, 20, true],
    ]);
    // A win in another mode, or time on a point outside King of the Yard, counts for none of them.
    const q = M.defaultProfile();
    Meta.ensureDay(q, '2026-11-11');
    q.meta.missions = ['winhold', 'onpoint30', 'holdpts20'].map((id) => ({ id, progress: 0, claimed: false }));
    expect(M.applyBattleResult(q, 0, battle({ mode: 'tdm', outcome: 'win' })).missions.map((l) => l.after)).toEqual([0, 0, 0]);
  });

  it('points scored on the point add up to the bronze, silver and gold hold achievements', async () => {
    const tiers = Meta.ACHIEVEMENTS.filter((a) => a.id.startsWith('hold'));
    expect(tiers.map((a) => [a.id, a.tier, a.target])).toEqual([
      ['hold100', 'bronze', 100],
      ['hold1000', 'silver', 1000],
      ['hold5000', 'gold', 5000],
    ]);
    const p = M.defaultProfile();
    M.applyBattleResult(p, 0, await holdBattle(40));
    expect(p.meta.counters).toMatchObject({ pointScore: 40, pointSeconds: 40, pointCaptures: 1 });
    const view = (id: string) => Meta.achievementViews(p).find((a) => a.def.id === id)!;
    expect([view('hold100').value, view('hold100').unlocked]).toEqual([40, false]);
    M.applyBattleResult(p, 0, battle({ mode: 'hold', pointScore: 60, pointSeconds: 70, pointCaptures: 2 }));
    expect(view('hold100').unlocked).toBe(true);
    expect(view('hold1000').unlocked).toBe(false);
    const credits = p.credits;
    expect(typeof Meta.claimAchievement(p, 'hold100')).toBe('object');
    expect(p.credits).toBe(credits + Meta.TIER_REWARD.bronze.credits);
  });
});

describe('meta: saves', () => {
  it('old saves without meta and damaged meta blocks load safely', () => {
    const old = JSON.parse(JSON.stringify(M.defaultProfile()));
    delete old.meta;
    const p = M.normalizeProfile(old);
    expect(p.meta).toEqual(Meta.emptyMeta());
    const bad = JSON.parse(JSON.stringify(M.defaultProfile()));
    bad.meta = { day: 5, missions: [{ id: 'nope', progress: 1 }, { id: 'play3', progress: 99, claimed: 1 }, null], claimed: ['kills10', 'kills10', 'zzz', 3], counters: { crates: -4, x: 'y', modulesDestroyed: 7.6 }, crate: { outcome: 'huh', reward: { credits: 'a', components: { gears: 2, bogus: 5 } } } };
    const q = M.normalizeProfile(bad);
    expect(q.meta.missions).toEqual([{ id: 'play3', progress: 3, claimed: true }]);
    expect(q.meta.day).toBe('');
    expect(q.meta.claimed).toEqual(['kills10']);
    expect(q.meta.counters).toEqual({ crates: 0, x: 0, modulesDestroyed: 7 });
    expect(q.meta.crate).toEqual({ outcome: 'loss', reward: { credits: 0, xp: 0, components: { gears: 2 } } });
    // A day with fewer than three valid missions is re-rolled on the next ensureDay.
    expect(Meta.ensureDay(q, '2026-11-11')).not.toBeNull();
    expect(q.meta.missions).toHaveLength(3);
  });

  it('meta survives a save/load round trip', () => {
    const p = M.defaultProfile();
    Meta.ensureDay(p, '2026-11-11');
    M.applyBattleResult(p, 0, battle({ crate: true }));
    const q = M.normalizeProfile(JSON.parse(JSON.stringify(p)));
    expect(q.meta).toEqual(p.meta);
  });
});
