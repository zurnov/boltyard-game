// Per-battle counters for missions/achievements that the sim's robot stats do not keep
// (Stage 7). Fed from the sim events: the browser drains them for live battles (offline and
// online) and battles running in the background; the server (issue #39) feeds one per human
// robot of an online match, so its rewards count missions the same way. Pure.

import type { SimEvent } from './events';
import type { RobotId, Team } from '../shared/types';

export class BattleTally {
  modulesDestroyed = 0;
  pickups = 0;
  deviceUses = 0;
  // Issue #81 — King of the Yard, from the mode's `holdSecond` and `holdPoint` events.
  /** Seconds this robot stood on the open point (held by either team, contested or empty). */
  pointSeconds = 0;
  /** Points its team scored while it stood on the point. */
  pointScore = 0;
  /** Times its team took the point while it stood on it (from empty, contested or the enemy). */
  pointCaptures = 0;
  /** Last robot that damaged each module ("target:slot"): credits the final hit. */
  private lastHit = new Map<string, RobotId | null>();
  /** The point's holder at the last `holdSecond`. */
  private lastHolder: Team | null = null;

  feed(events: readonly SimEvent[], me: RobotId): void {
    for (const e of events) {
      switch (e.type) {
        case 'damage':
          this.lastHit.set(`${e.targetId}:${e.slot}`, e.sourceId);
          break;
        case 'moduleDestroyed':
          if (e.robotId !== me && this.lastHit.get(`${e.robotId}:${e.slot}`) === me) this.modulesDestroyed++;
          break;
        case 'pickupTaken':
          if (e.robotId === me) this.pickups++;
          break;
        case 'deviceUsed':
          if (e.robotId === me) this.deviceUses++;
          break;
        case 'holdSecond': {
          const mine: Team | null = e.red.includes(me) ? 'red' : e.blue.includes(me) ? 'blue' : null;
          if (mine) {
            this.pointSeconds++;
            if (e.holder === mine && this.lastHolder !== mine) this.pointCaptures++;
          }
          this.lastHolder = e.holder;
          break;
        }
        case 'holdPoint':
          if (e.robots.includes(me)) this.pointScore += e.points;
          break;
      }
    }
  }
}
