// Garage/profile rules (src/client/profile/model.ts — pure, no DOM).
import { describe, expect, it } from 'vitest';
import * as M from '../src/client/profile/model';
import { STARTER_CREDITS } from '../src/shared/catalog';
import { STARTER_LOADOUT, validateLoadout } from '../src/shared/loadout';

describe('profile model', () => {
  it('fresh profile: Patch ready, 3 platforms, 1500 credits, nothing loose', () => {
    const p = M.defaultProfile();
    expect(p.credits).toBe(STARTER_CREDITS);
    expect(p.robots).toHaveLength(3);
    const l = M.robotLoadout(p, 0)!;
    expect(validateLoadout(l).ok).toBe(true);
    expect(l.name).toBe('Patch');
    expect(Object.keys(p.inventory)).toHaveLength(0);
    expect('ammo' in p.robots[0]! || 'condition' in p.robots[0]!).toBe(false);
    expect(M.robotLoadout(p, 1)).toBeNull();
    expect(M.ownership(p, 'grip').onRobots).toBe(2);
  });

  it('workbench: assemble, class rule, quick assemble, disassemble', () => {
    const p = M.defaultProfile();
    expect(M.assembleModule(p, 'grip', ['rivet']).ok).toBe(false); // nothing loose
    expect(M.buyPart(p, 'grip').ok).toBe(true);
    expect(M.buyPart(p, 'rivet').ok).toBe(true);
    expect(M.insetFits('grip', 'hammer').ok).toBe(false);
    const q = M.quickAssemble(p, 'grip');
    expect(q.ok).toBe(true);
    expect(p.modules).toHaveLength(1);
    expect(p.inventory.grip).toBeUndefined();
    expect(M.disassembleModule(p, p.modules[0]!.uid).ok).toBe(true);
    expect(p.inventory.grip).toBe(1);
    expect(p.inventory.rivet).toBe(1);
  });

  it('mounting swaps modules; unmount removes attached', () => {
    const p = M.defaultProfile();
    M.buyPart(p, 'grip');
    M.buyPart(p, 'rivet');
    const m = M.quickAssemble(p, 'grip');
    if (!m.ok) throw new Error(m.error);
    expect(M.mountModule(p, 0, m.value.uid, 0).ok).toBe(true);
    expect(p.modules).toHaveLength(1);
    expect(Object.keys(p.modules[0]!).sort()).toEqual(['housing', 'insets', 'kind', 'uid']);
    expect(M.unmount(p, 0, 'body').ok).toBe(true);
    const r = p.robots[0]!;
    expect(r.body).toBeNull();
    expect(r.head).toBeNull();
    expect(r.weapons).toHaveLength(0);
    expect(p.inventory.bucket).toBe(1);
    expect(p.inventory.mine).toBe(1);
    expect(p.modules.filter((x) => x.kind === 'weapon')).toHaveLength(3);
    // weapons cannot go on before a body
    const w = p.modules.find((x) => x.kind === 'weapon')!;
    expect(M.mountModule(p, 0, w.uid).ok).toBe(false);
  });

  it('upgrades gate on player level and components', () => {
    const p = M.defaultProfile();
    expect(M.upgradeCheck(p, 'rivet')!.blocker).toMatch(/level 2/);
    p.xp = 100000;
    expect(M.upgradeCheck(p, 'rivet')!.blocker).toMatch(/coils/);
    p.components.coils = 5;
    expect(M.upgradePart(p, 'rivet').ok).toBe(true);
    expect(M.robotLoadout(p, 0)!.upgrades).toEqual({ rivet: 1 });
  });

  it('battle result adds credits/xp/components; the robot comes back intact and ready', () => {
    const p = M.defaultProfile();
    const before = JSON.stringify(p.robots[0]);
    const sum = M.applyBattleResult(p, 0, {
      outcome: 'win', damage: 400, kills: 2, died: false, objectiveActions: 0, shotsFired: 50, shotsHit: 20, durationSec: 120, rank: 1, seed: 42,
    });
    // Credits: 80% of the battle score (100 + 60 + 100) minus 150, at least 25; XP = score.
    expect(sum.xp).toBe(260);
    expect(sum.credits).toBe(Math.max(25, Math.round(260 * 0.8) - 150));
    expect(p.credits).toBe(STARTER_CREDITS + sum.credits);
    expect(Object.values(sum.components).reduce((a, b) => a + (b ?? 0), 0)).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(p.robots[0])).toBe(before);
    expect(M.robotStatus(p.robots[0]!).complete).toBe(true);
    expect(p.stats.wins).toBe(1);
  });

  it('a lost battle with nothing done still pays credits and never takes any', () => {
    const p = M.defaultProfile();
    const sum = M.applyBattleResult(p, 0, {
      outcome: 'loss', damage: 0, kills: 0, died: true, objectiveActions: 0, shotsFired: 0, shotsHit: 0, durationSec: 30, rank: 1, seed: 7,
    });
    expect(sum.credits).toBeGreaterThan(0);
    expect(p.credits).toBe(STARTER_CREDITS + sum.credits);
  });

  it('a robot with a battle still running in the background is ready at once', () => {
    const p = M.defaultProfile();
    p.pendingBattles.push({ id: 1, slot: 0, map: 'foundry2', mode: 'tdm', seed: 1, rank: 1, localId: 1, startTick: 0, players: [], snapshot: null });
    const back = M.normalizeProfile(JSON.parse(JSON.stringify(p)));
    expect(back.pendingBattles).toHaveLength(1);
    expect(M.robotStatus(back.robots[0]!).complete).toBe(true);
  });

  it('rich profile is valid and normalize round-trips', () => {
    const p = M.richProfile();
    expect(M.playerLevel(p)).toBe(30);
    expect(validateLoadout(M.robotLoadout(p, 1)!).ok).toBe(true);
    const back = M.normalizeProfile(JSON.parse(JSON.stringify(p)));
    expect(back.robots).toHaveLength(p.robots.length);
    expect(M.normalizeProfile({ version: 2, settings: { invertY: true } }).settings.invertY).toBe(true);
  });
});

describe('Stage 5: damaged saves', () => {
  it('normalizeProfile repairs non-numeric credits and names, and drops old ammo and condition', () => {
    const raw = { ...M.defaultProfile(), credits: 'lots', xp: null, robots: [{ name: 5, condition: { body: 'x', chassis: 3 }, ammo: ['a'] }] };
    const p = M.normalizeProfile(JSON.parse(JSON.stringify(raw)));
    expect(p.credits).toBe(1500);
    expect(p.xp).toBe(0);
    expect(typeof p.robots[0]!.name).toBe('string');
    expect('condition' in p.robots[0]!).toBe(false);
    expect('ammo' in p.robots[0]!).toBe(false);
    expect(p.robots).toHaveLength(3);
  });
});

describe('a stored unfinished battle on a map that has left the game', () => {
  const pending = (id: number, map: string) => ({ id, slot: 0, map, mode: 'tdm', seed: 1, rank: 1, localId: 1, startTick: 0, players: [], snapshot: null });

  it('is dropped silently on load: no loss recorded, no pending battle left', () => {
    const base = JSON.parse(JSON.stringify(M.defaultProfile())) as Record<string, unknown>;
    const old = { ...JSON.parse(JSON.stringify(base)), pendingBattles: [pending(7, 'gulch')] };
    const p = M.normalizeProfile(old);
    expect(p.pendingBattles).toEqual([]);
    // nothing else changes: the same save without the battle loads to the same profile
    expect(p).toEqual(M.normalizeProfile(base));
  });

  it('one on a map that still exists stays pending (the no-dodging rule still applies to it)', () => {
    const old = { ...JSON.parse(JSON.stringify(M.defaultProfile())), pendingBattles: [pending(8, 'foundry2'), pending(9, 'highmark')] };
    const p = M.normalizeProfile(old);
    expect(p.pendingBattles.map((b) => [b.id, b.map])).toEqual([[8, 'foundry2']]);
  });
});

describe('Stage 7: no repairs — old saves', () => {
  it('a save from before keeps its robots and parts but loses damage, ammo, locks and repair settings', () => {
    const old = JSON.parse(JSON.stringify(M.defaultProfile())) as Record<string, unknown>;
    const robots = old.robots as Record<string, unknown>[];
    Object.assign(robots[0]!, { condition: { body: 0.2, weapon0: 0 }, ammo: [3, 0, null, null], locked: true });
    old.modules = [{ uid: 4, kind: 'weapon', housing: 'grip', insets: ['rivet'], condition: 0.3, ammo: 12 }];
    old.autoRepair = true;
    old.autoResupply = true;
    old.wornHeads = [{ id: 'bucket', condition: 0.4 }];
    old.pendingBattles = [{ id: 9, slot: 0, map: 'foundry2', mode: 'tdm', seed: 1, rank: 1, localId: 1, startTick: 0, players: [], snapshot: null, startCondition: { body: 0.5 } }];
    const p = M.normalizeProfile(old);
    const r = p.robots[0] as unknown as Record<string, unknown>;
    expect(r.condition).toBeUndefined();
    expect(r.ammo).toBeUndefined();
    expect(r.locked).toBeUndefined();
    expect(M.robotLoadout(p, 0)!.name).toBe('Patch');
    expect(p.modules).toEqual([{ uid: 4, kind: 'weapon', housing: 'grip', insets: ['rivet'] }]);
    const top = p as unknown as Record<string, unknown>;
    expect(top.autoRepair).toBeUndefined();
    expect(top.autoResupply).toBeUndefined();
    expect(top.wornHeads).toBeUndefined();
    expect(p.pendingBattles).toHaveLength(1);
    expect((p.pendingBattles[0] as unknown as Record<string, unknown>).startCondition).toBeUndefined();
    expect(M.robotStatus(p.robots[0]!).complete).toBe(true);
  });
});

describe('robot names on new platforms', () => {
  it('a robot built on a fresh platform is named after the platform, not "Empty platform"', () => {
    const p = M.defaultProfile(); // platform 2 (slot 1) is empty
    p.credits = 10_000;
    expect(M.buyPart(p, 'scoot').ok).toBe(true);
    expect(M.buyPart(p, 'stocker').ok).toBe(true);
    expect(M.quickAssemble(p, 'scoot').ok).toBe(true);
    expect(M.mountModule(p, 1, p.modules[0]!.uid).ok).toBe(true);
    expect(p.robots[1]!.name).toBe('Robot 2');
  });

  it('a save with a built robot still called "Empty platform" gets the platform name on load', () => {
    const old = JSON.parse(JSON.stringify(M.defaultProfile())) as M.ProfileData;
    old.robots[1] = { ...M.robotFromLoadout(STARTER_LOADOUT), name: 'Empty platform' };
    const p = M.normalizeProfile(old);
    expect(p.robots[1]!.name).toBe('Robot 2');
    expect(p.robots[2]!.name).toBe('Empty platform'); // still empty, keeps the placeholder
    expect(p.robots[0]!.name).toBe('Patch');
  });
});

describe('robot as far as it is built (garage preview)', () => {
  it('an empty platform has nothing to show; a chassis alone is shown on its own', () => {
    const p = M.defaultProfile();
    p.credits = 10_000;
    expect(M.robotBuild(p, 1)).toBeNull();
    M.buyPart(p, 'scoot');
    M.buyPart(p, 'stocker');
    M.quickAssemble(p, 'scoot');
    M.mountModule(p, 1, p.modules[0]!.uid);
    expect(M.robotBuild(p, 1)).toEqual({
      name: 'Robot 2',
      chassis: { frame: 'scoot', engine: 'stocker' },
      body: null,
      head: null,
      weapons: [],
      devices: [null, null],
    });
  });

  it('a complete robot is shown whole, with its paint', () => {
    const p = M.defaultProfile();
    M.setPaint(p, 0, 'chassis', '#c8382b');
    const b = M.robotBuild(p, 0)!;
    expect(b.body).toEqual({ shell: 'tin', batteries: ['cell'] });
    expect(b.head).toBe('bucket');
    expect(b.weapons).toEqual([
      { mechanism: 'grip', barrels: ['rivet'] },
      { mechanism: 'grip', barrels: ['rivet'] },
    ]);
    expect(b.devices).toEqual(['mine', null]);
    expect(b.paint).toEqual({ chassis: '#c8382b' });
  });
});

describe('Quick assemble shows what it will use', () => {
  it('picks the cheapest owned part that fits, or nothing when none fits', () => {
    const p = M.defaultProfile();
    p.credits = 10_000;
    p.xp = 999_999; // every part unlocked
    for (const id of ['grip', 'zapper', 'pepper', 'hammer']) M.buyPart(p, id);
    // Grip is Light: Pepper (500) and Zapper (700) fit, Hammerdrill (Medium) does not.
    expect(M.quickAssemblePick(p, 'grip')).toEqual(['pepper']);
    // Clamp (Medium) has nothing but Hammerdrill.
    M.buyPart(p, 'clamp');
    expect(M.quickAssemblePick(p, 'clamp')).toEqual(['hammer']);
    M.sellPart(p, 'hammer');
    expect(M.quickAssemblePick(p, 'clamp')).toBeNull();
  });
});

describe('Twin takes two matching barrels', () => {
  const rich = (): M.ProfileData => {
    const p = M.defaultProfile();
    p.credits = 100_000;
    p.xp = 999_999; // every part unlocked
    return p;
  };

  it('needs two of the same barrel to save', () => {
    const p = rich();
    for (const id of ['twin', 'hammer', 'arc']) M.buyPart(p, id);
    expect(M.insetSlots('twin')).toEqual({ category: 'barrel', min: 2, max: 2 });
    expect(M.assembleModule(p, 'twin', ['hammer']).ok).toBe(false); // one socket left empty
    expect(M.insetFits('twin', 'arc', ['hammer']).ok).toBe(false); // second barrel must match
    expect(M.assembleModule(p, 'twin', ['hammer', 'arc']).ok).toBe(false);
    expect(M.assembleModule(p, 'twin', ['hammer', 'hammer']).ok).toBe(false); // owns only one Hammerdrill
    M.buyPart(p, 'hammer');
    const m = M.assembleModule(p, 'twin', ['hammer', 'hammer']);
    expect(m.ok && m.value.insets).toEqual(['hammer', 'hammer']);
    expect(p.inventory.hammer).toBeUndefined();
    expect(M.moduleName('twin', ['hammer', 'hammer'])).toBe('Twin + Hammerdrill ×2');
  });

  it('quick assemble picks the cheapest barrel owned twice', () => {
    const p = rich();
    for (const id of ['twin', 'hammer', 'arc', 'arc']) M.buyPart(p, id);
    expect(M.quickAssemblePick(p, 'twin')).toEqual(['arc', 'arc']);
    M.sellPart(p, 'arc');
    expect(M.quickAssemblePick(p, 'twin')).toBeNull();
    expect(M.quickAssemble(p, 'twin').ok).toBe(false);
  });

  it('an old save with a one-barrel Twin gets its pair', () => {
    const old = JSON.parse(JSON.stringify(M.defaultProfile())) as Record<string, unknown>;
    old.modules = [{ uid: 7, kind: 'weapon', housing: 'twin', insets: ['arc'] }];
    const p = M.normalizeProfile(old);
    expect(p.modules[0]!.insets).toEqual(['arc', 'arc']);
  });
});
