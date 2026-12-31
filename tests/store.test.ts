// Store "Showroom" rules (src/client/ui/store/showroom.ts — pure, no DOM): the chips, stat
// bars and buy state the store shows for a part. Expected values are read off the catalog.
import { describe, expect, it } from 'vitest';
import { findPart } from '../src/shared/catalog';
import * as M from '../src/client/profile/model';
import { xpForLevel } from '../src/shared/economy';
import { buyState, partChips, statBars } from '../src/client/ui/store/showroom';

const part = (id: string) => findPart(id)!;

describe('store showroom', () => {
  it('mechanism modifiers are chips marked by whether they help: less spread is good, less rate is bad', () => {
    // Steady: rate -10%, spread -40% (range +15% on an exact barrel, issue #141)
    expect(partChips(part('steady'))).toEqual([
      { text: 'Rate −10%', effect: 'bad' },
      { text: 'Spread −40%', effect: 'good' },
      { text: 'Range +15% on exact barrels', effect: 'good' },
    ]);
  });

  it('extra energy per shot is a cost even though the number goes up', () => {
    // Twitch: rate +35%, spread +30% (range -20% on an exact barrel), +1 energy/shot
    expect(partChips(part('twitch'))).toEqual([
      { text: 'Rate +35%', effect: 'good' },
      { text: 'Spread +30%', effect: 'bad' },
      { text: 'Range −20% on exact barrels', effect: 'bad' },
      { text: '+1 energy/shot', effect: 'bad' },
    ]);
  });

  it('more damage and faster projectiles help', () => {
    // Ram: damage +20%, rate -15%. Sling: rate -10%, projectile speed +40%
    expect(partChips(part('ram'))).toEqual([
      { text: 'Damage +20%', effect: 'good' },
      { text: 'Rate −15%', effect: 'bad' },
    ]);
    expect(partChips(part('sling'))).toEqual([
      { text: 'Rate −10%', effect: 'bad' },
      { text: 'Projectile speed +40%', effect: 'good' },
    ]);
  });

  it('Twin says it mounts two barrels, and a plain mechanism has no chips', () => {
    expect(partChips(part('twin'))).toEqual([
      { text: 'Two barrels', effect: 'neutral' },
      { text: 'Damage −38%', effect: 'bad' },
    ]);
    expect(partChips(part('grip'))).toEqual([]);
  });

  it('engines show their speed and weight-limit trade as chips', () => {
    // Sprinter: +10% speed, -25 weight limit. Hauler: -8% speed, +40 weight limit. Stocker: neither.
    expect(partChips(part('sprinter'))).toEqual([
      { text: 'Speed +10%', effect: 'good' },
      { text: 'Weight limit −25', effect: 'bad' },
    ]);
    expect(partChips(part('hauler'))).toEqual([
      { text: 'Speed −8%', effect: 'bad' },
      { text: 'Weight limit +40', effect: 'good' },
    ]);
    expect(partChips(part('stocker'))).toEqual([]);
  });

  it('barrels show their fire type and whether they use ammo or energy', () => {
    // Rivet: rapid fire, 480 ammo. Zapper: rapid fire, energy, 1 per shot. Skipper: ricochet, 120 ammo.
    expect(partChips(part('rivet'))).toEqual([
      { text: 'Rapid fire', effect: 'neutral', kind: 'type' },
      { text: '480 ammo', effect: 'neutral' },
    ]);
    expect(partChips(part('zapper'))).toEqual([
      { text: 'Rapid fire', effect: 'neutral', kind: 'type' },
      { text: '1 energy/shot', effect: 'neutral', kind: 'energy' },
    ]);
    expect(partChips(part('skipper'))[0]).toEqual({ text: 'Ricochet', effect: 'neutral', kind: 'type' });
  });

  it('frames show how they move', () => {
    expect(partChips(part('scoot'))).toEqual([{ text: 'Wheeler', effect: 'neutral', kind: 'type' }]);
  });

  it('buy state: locked below the unlock level, short of credits, or what is left after buying', () => {
    const p = M.defaultProfile(); // level 1, 1500 credits
    expect(buyState(p, part('steady'))).toEqual({ kind: 'locked', level: 6 });
    expect(buyState(p, part('rivet'))).toEqual({ kind: 'ok', left: 1300 });
    p.xp = xpForLevel(13);
    expect(buyState(p, part('twin'))).toEqual({ kind: 'short', need: 900 });
    expect(buyState(p, part('steady'))).toEqual({ kind: 'ok', left: 600 });
  });

  it('stat bars fill against the best part of the same category', () => {
    // Brute durability 240; the toughest mechanism is Ram at 340.
    const v = statBars(part('brute'), M.defaultProfile());
    expect(v.bars).toHaveLength(1);
    expect(v.bars[0]).toMatchObject({ label: 'Durability', text: '240' });
    expect(v.bars[0]!.fill).toBeCloseTo(240 / 340, 5);
    expect(v.bars[0]!.delta).toBeUndefined();
  });

  it('stat bars compare with the same kind of part on the selected robot', () => {
    // Patch (the starter robot) carries Grip mechanisms with Rivet barrels.
    const p = M.defaultProfile();
    const patch = p.robots[0];
    const brute = statBars(part('brute'), p, patch);
    expect(brute.comparedWith).toBe('Grip');
    // Brute 240 durability vs Grip 160
    expect(brute.bars[0]!.delta).toEqual({ text: '80', better: true });
    expect(brute.bars[0]!.equippedFill).toBeCloseTo(160 / 340, 5);
    // Zapper vs Rivet: DPS 45 vs 33.2, damage 15 vs 8.3, range 45 vs 45 (Zapper exact since issue #139)
    const zapper = statBars(part('zapper'), p, patch);
    expect(zapper.comparedWith).toBe('Rivet');
    expect(zapper.bars.map((b) => [b.label, b.delta])).toEqual([
      ['DPS', { text: '11.8', better: true }],
      ['Damage', { text: '6.7', better: true }],
      ['Range', { text: 'same', better: null }],
    ]);
    // a weaker part shows what you would lose
    expect(statBars(part('twitch'), p, patch).bars[0]!.delta).toEqual({ text: '20', better: false });
  });

  it('a part is not compared with itself', () => {
    const p = M.defaultProfile();
    const grip = statBars(part('grip'), p, p.robots[0]);
    expect(grip.comparedWith).toBeUndefined();
    expect(grip.bars[0]!.delta).toBeUndefined();
  });

  it('stat bars use the player\'s upgrade level and never overflow', () => {
    // Ram is the toughest mechanism (340); upgraded to level 10 (+4% per level) it has 476.
    const p = M.defaultProfile();
    p.upgrades.ram = 10;
    const bar = statBars(part('ram'), p).bars[0]!;
    expect(bar.text).toBe('476');
    expect(bar.fill).toBe(1);
  });

  it('stats without a bar are listed as facts, leaving out what the chips already say', () => {
    const p = M.defaultProfile();
    // Rivet: rate 4.0/s, spread up to 3.5° (bloom, issue #143), weight 12 (type and ammo are chips)
    expect(statBars(part('rivet'), p).facts).toEqual([
      { label: 'Rate', text: '4.0/s' },
      { label: 'Spread', text: '0.5–3.5°' },
      { label: 'Weight', text: '12' },
    ]);
    // Brute: weight 16 (modifiers are chips)
    expect(statBars(part('brute'), p).facts).toEqual([{ label: 'Weight', text: '16' }]);
  });
});
