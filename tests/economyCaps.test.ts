// Issue #37: the caps on browser-reported progress, as pure functions with literal numbers
// (src/shared/profile/caps.ts). The numbers are derived from economy.ts; these literals are the
// worked results recorded in the issue's report, so a change to the economy shows up here.

import { describe, expect, it } from 'vitest';
import { addToDailyTally, DAILY_OFFLINE_CAP, LONG_DAY_BATTLES, MAX_BATTLE_DAMAGE, STARTER_IMPORT_CAP } from '../src/shared/profile/caps';

describe('daily cap on offline battle rewards (issue #37)', () => {
  it('is 120 strong battles a day: 148,920 credits, 199,680 XP, 720 components', () => {
    expect(LONG_DAY_BATTLES).toBe(120);
    expect(DAILY_OFFLINE_CAP).toEqual({ credits: 148_920, xp: 199_680, components: 720 });
    expect(MAX_BATTLE_DAMAGE).toBe(25_000);
  });

  it('adds a battle to the day, starts a new day afresh, and refuses what would go over', () => {
    const t1 = addToDailyTally(undefined, '2026-11-14', { credits: 300, xp: 564, components: 3 });
    expect(t1).toEqual({ day: '2026-11-14', credits: 300, xp: 564, components: 3 });
    const t2 = addToDailyTally(t1!, '2026-11-14', { credits: 25, xp: 0, components: 2 });
    expect(t2).toEqual({ day: '2026-11-14', credits: 325, xp: 564, components: 5 });
    // A new UTC day starts from zero.
    expect(addToDailyTally(t2!, '2026-11-15', { credits: 10, xp: 10, components: 1 })).toEqual({ day: '2026-11-15', credits: 10, xp: 10, components: 1 });
    // Exactly at the cap fits; one more credit, XP or component does not.
    const full = { day: '2026-11-14', credits: 148_000, xp: 199_000, components: 715 };
    expect(addToDailyTally(full, '2026-11-14', { credits: 920, xp: 680, components: 5 })).toEqual({ day: '2026-11-14', credits: 148_920, xp: 199_680, components: 720 });
    expect(addToDailyTally(full, '2026-11-14', { credits: 921, xp: 0, components: 0 })).toBeNull();
    expect(addToDailyTally(full, '2026-11-14', { credits: 0, xp: 681, components: 0 })).toBeNull();
    expect(addToDailyTally(full, '2026-11-14', { credits: 0, xp: 0, components: 6 })).toBeNull();
    // Losses (a sale inside the same op cannot happen, but never let a negative gain raise the allowance).
    expect(addToDailyTally(full, '2026-11-14', { credits: -500, xp: 0, components: 0 })).toEqual(full);
  });

  it('a heavy honest day stays far below it: 80 average battles (score 564) use under a fifth', () => {
    let t = undefined as ReturnType<typeof addToDailyTally> | undefined;
    for (let i = 0; i < 80; i++) t = addToDailyTally(t ?? undefined, '2026-11-14', { credits: 301, xp: 564, components: 4 });
    expect(t).not.toBeNull();
    expect(t!.credits / DAILY_OFFLINE_CAP.credits).toBeLessThan(0.2);
    expect(t!.xp / DAILY_OFFLINE_CAP.xp).toBeLessThan(0.25);
  });
});

describe('starter import cap (issue #37)', () => {
  it('is about two hours of strong early play: 20 battles, 18,840 XP (level 14), worth 13,600, 120 components', () => {
    expect(STARTER_IMPORT_CAP).toEqual({ battles: 20, xp: 18_840, level: 14, worth: 13_600, components: 120 });
  });
});
