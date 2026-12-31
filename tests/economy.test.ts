import { describe, expect, it } from 'vitest';
import { getBarrel, getFrame, STARTER_CREDITS, STARTER_INVENTORY } from '../src/shared/catalog';
import {
  componentDropCount,
  deviceCooldownMult,
  levelFromXp,
  CREDIT_OFFSET,
  CREDIT_SHARE,
  MIN_BATTLE_CREDITS,
  matchCredits,
  matchScore,
  matchXp,
  moduleParts,
  robotSlotPrice,
  sellPrice,
  upgradeCost,
  upgradeMult,
  upgradeRequiredPlayerLevel,
  xpForLevel,
} from '../src/shared/economy';
import { STARTER_LOADOUT } from '../src/shared/loadout';

describe('economy (§2.10)', () => {
  it('score: 1 per 4 damage, +30 per kill, +100 per objective, +100 win; scaled by rank; XP = score', () => {
    expect(matchScore({ damage: 400, kills: 2, objectiveActions: 1, won: true, rank: 1 })).toBe(100 + 60 + 100 + 100);
    expect(matchScore({ damage: 403, kills: 0, objectiveActions: 0, won: false, rank: 1 })).toBe(100);
    expect(matchScore({ damage: 400, kills: 0, objectiveActions: 0, won: false, rank: 3 })).toBe(120);
    expect(matchXp({ damage: 400, kills: 1, objectiveActions: 0, won: false, rank: 1 })).toBe(130);
  });

  it('credits (Stage 7, no repairs): 80% of the score minus 150, at least 25; a loss always pays', () => {
    expect(matchCredits({ damage: 400, kills: 2, objectiveActions: 1, won: true, rank: 1 })).toBe(Math.round(360 * CREDIT_SHARE) - CREDIT_OFFSET);
    expect(matchCredits({ damage: 2000, kills: 3, objectiveActions: 0, won: true, rank: 1 })).toBe(Math.round(690 * 0.8) - 150);
    expect(matchCredits({ damage: 0, kills: 0, objectiveActions: 0, won: false, rank: 1 })).toBe(MIN_BATTLE_CREDITS);
    expect(matchCredits({ damage: -50, kills: 0, objectiveActions: 0, won: false, rank: 1 })).toBe(MIN_BATTLE_CREDITS);
  });

  it('components: 2–3 on a loss, 3–5 on a win', () => {
    expect(componentDropCount(false, 0)).toBe(2);
    expect(componentDropCount(false, 0.99)).toBe(3);
    expect(componentDropCount(true, 0)).toBe(3);
    expect(componentDropCount(true, 0.99)).toBe(5);
  });

  it('player level from XP, capped at 30', () => {
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(xpForLevel(2))).toBe(2);
    expect(levelFromXp(xpForLevel(2) - 1)).toBe(1);
    expect(levelFromXp(1e12)).toBe(30);
  });

  it('module parts per slot (devices count toward the body)', () => {
    const mods = moduleParts(STARTER_LOADOUT);
    expect(mods.chassis).toEqual(['scoot', 'stocker']);
    expect(mods.body).toEqual(['tin', 'cell', 'mine']);
    expect(mods.weapon1).toEqual(['grip', 'rivet']);
  });

  it('store: sell at 50%; slots: 3 free then 2000 each step', () => {
    expect(sellPrice('scoot')).toBe(Math.floor(getFrame('scoot').price / 2));
    expect(robotSlotPrice(3)).toBe(2000);
    expect(robotSlotPrice(4)).toBe(4000);
  });

  it('upgrades: +4%/level, devices −10% cooldown/level to 3, player level ≥ 2n, components by type', () => {
    expect(upgradeMult(0)).toBe(1);
    expect(upgradeMult(10)).toBeCloseTo(1.4);
    expect(deviceCooldownMult(3)).toBeCloseTo(0.7);
    expect(deviceCooldownMult(5)).toBeCloseTo(0.7);
    expect(upgradeRequiredPlayerLevel(4)).toBe(8);
    expect(upgradeCost(getFrame('scoot'), 2).component).toBe('gears');
    expect(upgradeCost(getBarrel('rivet'), 3)).toMatchObject({ components: 3, component: 'coils' });
  });

  it('starter kit: exactly the Patch robot, 1500 credits', () => {
    expect(STARTER_CREDITS).toBe(1500);
    expect(STARTER_INVENTORY).toMatchObject({ scoot: 1, stocker: 1, tin: 1, cell: 1, bucket: 1, grip: 2, rivet: 2, mine: 1 });
  });
});
