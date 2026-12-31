// Test Yard range (§2.9 `testyard`): a practice mode, not a match. No countdown; red is the
// player side, blue robots are target dummies that never move or fire (canAct = false).
// Destroyed dummies are rebuilt on their spawn point after DUMMY_RESPAWN s; a destroyed
// player robot is rebuilt at its spawn too. The session never ends by elimination; it
// ends (draw) only after an hour. Use with map 'testyard' and ai/roster buildTestYardRoster.

import type { RobotId } from '../../shared/types';
import type { Robot } from '../Robot';
import type { World } from '../World';
import { BaseMode } from './types';

export const DUMMY_RESPAWN = 4;

export class RangeMode extends BaseMode {
  // widened to string so Boot camp (bootcamp.ts) can extend the range
  readonly id: string = 'range';
  readonly name: string = 'Test Yard';

  constructor() {
    super('range');
    this.countdownTime = 0;
    this.matchTime = 3600;
    this.state.timer = 0;
    this.state.extra['respawn'] = {};
  }

  protected override tickActive(world: World, dt: number): void {
    const resp = this.state.extra['respawn'] as Record<string, number>;
    for (const key of Object.keys(resp)) {
      resp[key] = resp[key]! - dt;
      if (resp[key]! > 0) continue;
      delete resp[key];
      const r = world.getRobot(Number(key));
      if (!r || r.alive) continue;
      const sp = world.spawnPointFor(r);
      world.spawnRobotAt(r, sp.pos, sp.yaw);
      this.announce(world, r.team === 'blue' ? 'Target rebuilt' : 'Robot rebuilt', r.team);
    }
    if (this.state.timer <= 0) this.end(world, 'draw', 'time');
  }

  override onRobotDestroyed(world: World, victim: Robot, killerId: RobotId | null): void {
    super.onRobotDestroyed(world, victim, killerId);
    (this.state.extra['respawn'] as Record<string, number>)[String(victim.id)] = DUMMY_RESPAWN;
  }

  override canAct(_world: World, robot: Robot): boolean {
    return this.state.phase === 'active' && robot.team === 'red';
  }
}
