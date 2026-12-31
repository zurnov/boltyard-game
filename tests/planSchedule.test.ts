// Bot route-plan scheduling (issue #130): a room's bots share a budget of A* plans per tick,
// refused bots wait in a queue and go first, and each bot plans its opening route at its own
// moment in the countdown, so the bots never plan in lock-step.

import { describe, expect, it } from 'vitest';
import { BotController } from '../src/sim/ai/BotBrain';
import { openingPlanLead, PlanBudget, PLANS_PER_TICK } from '../src/sim/ai/planSchedule';
import { buildRoster } from '../src/sim/ai/roster';
import { World } from '../src/sim/World';

describe('bots in a 5v5 on a large map plan through the room budget', () => {
  it('plan their opening routes during the countdown, one per tick, and never exceed the budget in the fight', async () => {
    const world = await World.create({ map: 'foundry2', mode: 'tdm', players: buildRoster({ teamSize: 5, difficulty: 'mixed', seed: 3 }), seed: 3 });
    const bots = BotController.forWorld(world);
    const brains = world.robots.filter((r) => r.isBot).map((r) => bots.get(r.id)!);
    expect(brains.length).toBe(10);
    const countdownPlans: number[] = [];
    let fightTicks = 0;
    let fightPlans = 0;
    while (fightTicks < 60 * 20 && world.mode.phase !== 'ended') {
      const counting = world.mode.phase;
      const inputs = bots.computeInputs(world);
      const planned = brains.filter((b) => b.plannedAt === world.time).length;
      expect(planned, `plans on tick ${world.tick}`).toBeLessThanOrEqual(PLANS_PER_TICK);
      if (counting === 'countdown') countdownPlans.push(planned);
      else {
        fightTicks++;
        fightPlans += planned;
      }
      world.step(inputs);
      // At the whistle every bot already has its route.
      if (counting === 'countdown' && world.mode.phase === 'active') for (const b of brains) expect(b.routeSteps, `bot ${b.robotId} route at the whistle`).toBeGreaterThan(0);
    }
    expect(countdownPlans.reduce((s, n) => s + n, 0)).toBeGreaterThanOrEqual(10);
    // Bots keep re-planning in the fight (the budget queues them, it does not starve them).
    expect(fightPlans).toBeGreaterThan(100);
  });
});

describe('opening plan: each bot plans its first route at its own moment in the countdown', () => {
  it('falls between 0.3 s and 1.8 s before the whistle', () => {
    for (const seed of [1, 2, 99, 123456789]) {
      for (let id = 1; id <= 10; id++) {
        const lead = openingPlanLead(seed, id);
        expect(lead).toBeGreaterThanOrEqual(0.3);
        expect(lead).toBeLessThan(1.8);
      }
    }
  });

  it('spreads a room of ten bots over the window, in an order that changes with the seed', () => {
    const leads = (seed: number): number[] => Array.from({ length: 10 }, (_, i) => openingPlanLead(seed, i + 1));
    const a = leads(1);
    expect(Math.max(...a) - Math.min(...a)).toBeGreaterThan(0.9);
    // At 60 Hz: at least 7 of the 10 bots on ticks of their own.
    expect(new Set(a.map((s) => Math.round(s * 60))).size).toBeGreaterThanOrEqual(7);
    const order = (xs: number[]): number[] => xs.map((_, i) => i).sort((p, q) => xs[p]! - xs[q]!);
    expect(order(leads(2))).not.toEqual(order(a));
  });
});

describe('plan budget: at most `cap` route plans per room per tick', () => {
  it('grants the first ask of a tick and refuses the rest when the cap is 1', () => {
    const b = new PlanBudget(1);
    expect([b.request(1, 10), b.request(2, 10), b.request(3, 10)]).toEqual([true, false, false]);
  });

  it('serves refused bots on later ticks in the order they were refused, ahead of newcomers', () => {
    const b = new PlanBudget(1);
    b.request(1, 10);
    b.request(2, 10);
    b.request(3, 10);
    // Tick 11: a newcomer (4) asks before the queued bots; bot 2 waited longest.
    expect([b.request(4, 11), b.request(3, 11), b.request(2, 11)]).toEqual([false, false, true]);
    // Tick 12: bot 3 is next; bot 4 joined the queue behind it on tick 11.
    expect([b.request(4, 12), b.request(3, 12)]).toEqual([false, true]);
    expect(b.request(4, 13)).toBe(true);
  });

  it('a queued bot that stops asking loses its place', () => {
    const b = new PlanBudget(1);
    b.request(1, 10);
    b.request(2, 10);
    b.request(3, 10);
    // Tick 11: only bot 3 asks (bot 2 no longer needs a plan): it waits behind 2 for this tick...
    expect(b.request(3, 11)).toBe(false);
    // ...and on tick 12 bot 2 has dropped out of the queue, so 3 plans.
    expect(b.request(3, 12)).toBe(true);
  });

  it('with a cap of 2, two bots plan per tick', () => {
    const b = new PlanBudget(2);
    expect([1, 2, 3, 4, 5].map((id) => b.request(id, 0))).toEqual([true, true, false, false, false]);
    expect([5, 4, 3].map((id) => b.request(id, 1))).toEqual([false, true, true]);
    expect(b.request(5, 2)).toBe(true);
  });

  it('a bot asking twice in one tick does not take two places', () => {
    const b = new PlanBudget(1);
    expect(b.request(1, 0)).toBe(true);
    expect(b.request(2, 0)).toBe(false);
    expect(b.request(2, 0)).toBe(false);
    expect(b.request(3, 0)).toBe(false);
    expect([b.request(3, 1), b.request(2, 1)]).toEqual([false, true]);
    expect(b.request(3, 2)).toBe(true);
  });
});
