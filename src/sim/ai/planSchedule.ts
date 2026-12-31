// When bots may plan routes (issue #130). An A* route plan costs a few milliseconds on the
// large maps (up to ~10 ms), and every room ticks on the server's one thread, so plans that
// land on the same tick stall every room. Before this, a room's bots started planning on the
// same tick (the whistle) and then kept to the 0.3 s re-plan limit together: bursts of
// several plans every 18-19 ticks.
//
// - openingPlanLead: each bot plans its opening route in the countdown, at a moment of its own
//   (a per-bot phase from the match seed), so the whistle finds every route already planned.
// - PlanBudget: one per room (BotController); at most `cap` plans start per tick. A refused bot
//   keeps following the route it has (or heads straight for its goal) and asks again next
//   tick; refused bots wait in a queue and go first, oldest first. Once their plans land on
//   different ticks, each bot's own 0.3 s re-plan limit keeps them apart.
//
// Pure scheduling: no world access, seeded only, so the same match plays the same way.

import { Rng } from '../../shared/rng';
import type { RobotId } from '../../shared/types';

/**
 * The opening plans happen in this window before the whistle (seconds): inside the countdown
 * (COUNTDOWN_TIME, 5 s), late enough that targets are chosen, and at least the 0.3 s re-plan
 * limit before the whistle.
 */
export const OPENING_PLAN_WINDOW: readonly [number, number] = [0.3, 1.8];

/**
 * Seconds before the whistle at which bot `robotId` plans its opening route: a per-bot phase
 * from the match seed, spread over OPENING_PLAN_WINDOW. A stream of its own, so no bot's random
 * sequence changes.
 */
export function openingPlanLead(seed: number, robotId: RobotId): number {
  const [lo, hi] = OPENING_PLAN_WINDOW;
  return new Rng((seed ^ Math.imul(robotId, 0x7feb352d) ^ 0x5bd1e995) >>> 0).range(lo, hi);
}

/** Route plans one room's bots may start per tick. */
export const PLANS_PER_TICK = 1;

export class PlanBudget {
  private tick = Number.NaN;
  private used = 0;
  /** Bots refused a plan, oldest first; they hold the next slots. */
  private queue: RobotId[] = [];
  /** Bots that asked on the current tick (a queued bot that stops asking loses its place). */
  private asked = new Set<RobotId>();

  constructor(readonly cap = PLANS_PER_TICK) {}

  /** Whether bot `id` may start a route plan on `tick`. Refused bots should ask again each tick. */
  request(id: RobotId, tick: number): boolean {
    if (tick !== this.tick) this.begin(tick);
    this.asked.add(id);
    const at = this.queue.indexOf(id);
    // Queued bots ahead of this one hold slots even if they ask later in the tick.
    const ahead = at >= 0 ? at : this.queue.length;
    if (this.used + ahead < this.cap) {
      this.used++;
      if (at >= 0) this.queue.splice(at, 1);
      return true;
    }
    if (at < 0) this.queue.push(id);
    return false;
  }

  private begin(tick: number): void {
    this.queue = this.queue.filter((id) => this.asked.has(id));
    this.asked.clear();
    this.tick = tick;
    this.used = 0;
  }
}
