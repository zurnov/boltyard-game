import { describe, expect, it } from 'vitest';
import {
  allParts,
  BARRELS,
  BATTERIES,
  DEVICES,
  ENGINES,
  FRAMES,
  getBarrel,
  getFrame,
  getShell,
  HEADS,
  MECHANISMS,
  SHELLS,
} from '../src/shared/catalog';
import { DURABILITY_SCALE } from '../src/shared/constants';
import {
  computeStats,
  computeWeight,
  overweightMultiplier,
  resolveWeapon,
  robotRank,
  STARTER_LOADOUT,
  validateLoadout,
} from '../src/shared/loadout';
import { registeredDevices } from '../src/sim/devices';
import { registeredPickupTypes } from '../src/sim/pickups';
import { registeredBarrelFamilies } from '../src/sim/weapons';
import { fourArm, loadout, wm } from './helpers';

describe('catalogue (§2.6)', () => {
  it('contains every part of the plan', () => {
    expect(FRAMES.map((p) => p.id)).toEqual(['scoot', 'drift', 'stilt', 'dasher', 'grinder', 'strut', 'bulwark', 'colossus', 'crawler', 'skimmer', 'roller', 'raft']);
    expect(ENGINES.map((p) => p.id)).toEqual(['stocker', 'sprinter', 'hauler']);
    expect(SHELLS.map((p) => p.id)).toEqual(['tin', 'octo', 'keg', 'quad', 'vault', 'fortress', 'crate', 'boiler', 'citadel']);
    expect(BATTERIES.map((p) => p.id)).toEqual(['cell', 'tank', 'dynamo']);
    expect(HEADS.map((p) => p.id)).toEqual(['bucket', 'visor', 'lantern', 'periscope', 'kettle', 'goggles', 'beacon']);
    expect(MECHANISMS.map((p) => p.id)).toEqual(['grip', 'twitch', 'clamp', 'brute', 'yoke', 'sling', 'steady', 'twin', 'ram']);
    expect(BARRELS.map((p) => p.id)).toEqual([
      'rivet', 'pepper', 'zapper', 'dartline', 'needle', 'fizz', 'spritz', 'hammer', 'furnace', 'lancet', 'volley', 'piercer', 'longshot', 'haymaker', 'slag',
      // Stage 7 content pack 1 (§2.6b)
      'sparkler', 'skipper', 'stitch', 'arc', 'thumper', 'slugger', 'churn', 'sunbeam', 'scatterpack',
    ]);
    expect(DEVICES.map((p) => p.id)).toEqual(['mine', 'drainmine', 'tarmine', 'pal', 'torch', 'lob', 'bulkhead', 'ping', 'veil']);
  });

  it('part ids are unique across categories', () => {
    const ids = allParts().map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps key numbers from the plan', () => {
    const g = getFrame('grinder');
    expect([g.cls, g.type, g.durability, g.speed, g.weightLimit, g.terrain, g.turnRate]).toEqual(['M', 'tracker', 240, 8.5, 270, 0.6, 130]);
    const f = getShell('fortress');
    expect([f.arms, f.batterySlots, f.durability, f.weight]).toEqual([4, 2, 92, 340]); // 143 → 105: Stage 5 balance → 92: Stage 5 QA round 2 (PLAN Deviations)
    expect(getShell('tin').batterySlots).toBe(1);
    const v = getBarrel('volley');
    expect([v.damage, v.rockets, v.splashDamage, v.splashRadius, v.rate, v.projectileSpeed, v.ammo]).toEqual([7, 4, 2, 2.5, 0.5, 30, 60]); // Stage 3: splash 4 → 3; Stage 5: damage 11 → 7, splash 3 → 2, ammo ×2 (PLAN Deviations)
    const z = getBarrel('zapper');
    expect([z.energy, z.energyPerShot, z.ammo]).toEqual([true, 1, 0]); // 3 → 2 (Stage 3) → 1.5 (Stage 5) → 1 (Stage 5 QA round 2)
    expect([getBarrel('longshot').durability, getBarrel('longshot').weight]).toEqual([90, 45]);
  });

  it('has a handler for every barrel family, device and pick-up type', () => {
    for (const b of BARRELS) expect(registeredBarrelFamilies()).toContain(b.family);
    for (const d of DEVICES) expect(registeredDevices()).toContain(d.id);
    expect(registeredPickupTypes().sort()).toEqual(['ammo', 'energy', 'repair', 'speed']);
  });
});

describe('validateLoadout (§2.1)', () => {
  it('accepts the starter robot', () => {
    expect(validateLoadout(STARTER_LOADOUT)).toEqual({ ok: true, errors: [] });
    expect(validateLoadout(fourArm()).ok).toBe(true);
  });

  it('enforces barrel class = mechanism class', () => {
    const bad = loadout({ weapons: [wm('grip', 'hammer'), wm('grip', 'rivet')] });
    const v = validateLoadout(bad);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toMatch(/class/);
    expect(validateLoadout(loadout({ weapons: [wm('clamp', 'hammer'), wm('yoke', 'longshot')] })).ok).toBe(true);
  });

  it('weapon array length must equal the shell arm count', () => {
    expect(validateLoadout(loadout({ weapons: [wm('grip', 'rivet')] })).ok).toBe(false);
    expect(validateLoadout(loadout({ weapons: [null, null, null, null] })).ok).toBe(false); // tin has 2 arms
    const quad = fourArm();
    expect(validateLoadout({ ...quad, weapons: quad.weapons.slice(0, 2) }).ok).toBe(false);
    expect(validateLoadout({ ...quad, weapons: [null, null, null, null] }).ok).toBe(true); // no weapons is legal
  });

  it('battery slots: 1 on 2-arm shells, up to 2 on 4-arm shells, at least 1', () => {
    expect(validateLoadout(loadout({ body: { shell: 'tin', batteries: ['cell', 'cell'] } })).ok).toBe(false);
    expect(validateLoadout(loadout({ body: { shell: 'tin', batteries: [] } })).ok).toBe(false);
    const q = fourArm();
    expect(validateLoadout({ ...q, body: { shell: 'quad', batteries: ['cell'] } }).ok).toBe(true);
    expect(validateLoadout({ ...q, body: { shell: 'quad', batteries: ['cell', 'tank', 'dynamo'] } }).ok).toBe(false);
  });

  it('rejects unknown or mis-categorised ids, bad device arrays, paint and upgrades', () => {
    expect(validateLoadout(loadout({ chassis: { frame: 'tin', engine: 'stocker' } })).ok).toBe(false);
    expect(validateLoadout(loadout({ devices: ['mine'] })).ok).toBe(false);
    expect(validateLoadout(loadout({ devices: ['rivet', null] })).ok).toBe(false);
    expect(validateLoadout(loadout({ paint: { body: 'red' } })).ok).toBe(false);
    expect(validateLoadout(loadout({ upgrades: { rivet: 11 } })).ok).toBe(false);
    expect(validateLoadout(loadout({ upgrades: { mine: 4 } })).ok).toBe(false);
    expect(validateLoadout(loadout({ upgrades: { rivet: 10, mine: 3 }, paint: { all: '#aabbcc' } })).ok).toBe(true);
  });
});

describe('computeStats', () => {
  it('starter: weight, limit, scaled module durability, energy, rank', () => {
    const s = computeStats(STARTER_LOADOUT);
    // tin 40 + cell 10 + bucket 10 + 2×(grip 8 + rivet 12) + mine 8
    expect(s.weight).toBe(108);
    expect(s.weightLimit).toBe(130);
    expect(s.overweight).toBe(false);
    expect(s.weightMult).toBe(1);
    expect(s.topSpeed).toBe(11.5);
    expect(s.moduleMax.chassis).toBe(getFrame('scoot').durability * DURABILITY_SCALE);
    expect(s.moduleMax.body).toBe((getShell('tin').durability + 20) * DURABILITY_SCALE); // + device bonus
    expect(s.moduleMax.head).toBe(60 * DURABILITY_SCALE);
    expect(s.moduleMax.weapon0).toBe((40 + 50) * DURABILITY_SCALE);
    expect(s.moduleMax.weapon2).toBe(0);
    expect(s.energyCapacity).toBe(100);
    expect(s.energyRegen).toBe(8);
    expect(s.dps).toBeCloseTo(2 * 8.3 * 4);
    expect(s.rank).toBe(1);
  });

  it('engines modify speed and weight limit', () => {
    const s = computeStats(loadout({ chassis: { frame: 'scoot', engine: 'sprinter' } }));
    expect(s.weightLimit).toBe(105);
    expect(s.topSpeed).toBeCloseTo(11.5 * 1.1 * overweightMultiplier(108, 105));
    expect(computeStats(loadout({ chassis: { frame: 'scoot', engine: 'hauler' } })).weightLimit).toBe(170);
  });

  it('batteries add up', () => {
    const s = computeStats({ ...fourArm(), body: { shell: 'quad', batteries: ['tank', 'dynamo'] } });
    expect(s.energyCapacity).toBe(220);
    expect(s.energyRegen).toBe(19);
  });

  it('upgrades add 4% per level to the main stat', () => {
    const s = computeStats(loadout({ upgrades: { scoot: 5, rivet: 10, cell: 2 } }));
    expect(s.moduleMax.chassis).toBeCloseTo(getFrame('scoot').durability * 1.2 * DURABILITY_SCALE);
    expect(s.weapons[0]!.damage).toBeCloseTo(8.3 * 1.4);
    expect(s.energyCapacity).toBeCloseTo(108);
  });

  it('rank grows with weapons, devices and upgrades (1..7)', () => {
    expect(robotRank(STARTER_LOADOUT)).toBe(1);
    expect(robotRank({ ...fourArm(), devices: ['mine', 'ping'] })).toBe(4);
    const ups: Record<string, number> = {};
    for (const p of allParts()) ups[p.id] = p.category === 'device' ? 3 : 10;
    expect(robotRank({ ...fourArm(), devices: ['mine', 'ping'], upgrades: ups })).toBe(7);
  });
});

describe('weight vs limit (§2.2)', () => {
  it('no effect at or under the limit; −1% per 1% over; floor 30%', () => {
    expect(overweightMultiplier(100, 100)).toBe(1);
    expect(overweightMultiplier(50, 100)).toBe(1);
    expect(overweightMultiplier(110, 100)).toBeCloseTo(0.9);
    expect(overweightMultiplier(150, 100)).toBeCloseTo(0.5);
    expect(overweightMultiplier(170, 100)).toBeCloseTo(0.3);
    expect(overweightMultiplier(500, 100)).toBeCloseTo(0.3);
  });

  it('slows an overweight robot (top speed and acceleration)', () => {
    // Quad on a Scoot: way over the 130 limit
    const l = { ...fourArm(), chassis: { frame: 'scoot', engine: 'stocker' } };
    const s = computeStats(l);
    const w = computeWeight(l);
    expect(w).toBe(260 + 20 + 10 + 4 * (15 + 25) + 8);
    expect(s.overweight).toBe(true);
    expect(s.weightMult).toBeCloseTo(Math.max(0.3, 1 - (w - 130) / 130));
    expect(s.topSpeed).toBeCloseTo(11.5 * s.weightMult);
    const light = computeStats({ ...l, chassis: { frame: 'colossus', engine: 'stocker' } });
    expect(light.accel).toBeGreaterThan(0);
    expect(s.accel).toBeLessThan(computeStats(STARTER_LOADOUT).accel);
  });
});

describe('mechanism modifiers (§2.6)', () => {
  it('Twitch: rate +35%, spread +30%, +1 energy per shot', () => {
    const w = resolveWeapon(wm('twitch', 'rivet'), 0);
    expect(w.rate).toBeCloseTo(4 * 1.35);
    expect(w.spreadDeg).toBeCloseTo(getBarrel('rivet').spreadDeg * 1.3);
    expect(w.energyPerShot).toBe(1);
    expect(w.maxAmmo).toBe(480);
    expect(resolveWeapon(wm('twitch', 'zapper'), 0).energyPerShot).toBe(getBarrel('zapper').energyPerShot + 1);
  });
  it('Brute: damage +15%, rate −10%', () => {
    const w = resolveWeapon(wm('brute', 'volley'), 1);
    expect(w.damage).toBeCloseTo(getBarrel('volley').damage * 1.15);
    expect(w.splashDamage).toBeCloseTo(getBarrel('volley').splashDamage! * 1.15);
    expect(w.rate).toBeCloseTo(0.45);
    expect(w.side).toBe('R');
  });
  it('Sling: projectile speed +40%, rate −10%', () => {
    const w = resolveWeapon(wm('sling', 'haymaker'), 2);
    expect(w.projectileSpeed).toBeCloseTo(32 * 1.4);
    expect(w.rate).toBeCloseTo(0.45);
    expect(w.side).toBe('L');
  });
  it('plain mechanisms change nothing; module durability = housing + inset', () => {
    const w = resolveWeapon(wm('clamp', 'hammer'), 0);
    expect([w.damage, w.rate, w.spreadDeg]).toEqual([getBarrel('hammer').damage, 3, getBarrel('hammer').spreadDeg]);
    expect(w.durability).toBe((60 + 70) * DURABILITY_SCALE);
  });
});
