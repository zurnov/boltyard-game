// Where interact (F) does something (issue #61): the client's Latch mode keeps F held only while
// the robot is at such a spot, so leaving the zone, dying or the objective completing releases it.
// Read from the mode's objectives alone (online clients get them in every snapshot), with the
// sim's own zone test (objectives.ts `near`, ZONE_RADIUS). Today only Bomb Squad uses interact:
//   - carrying your team's bomb inside the enemy target zone (planting, bombs.ts tickBomb);
//   - next to an enemy bomb that is planted (defusing).
// Allocation-free (it runs every input frame).

import type { RobotId, Team, Vec3 } from '../../shared/types';
import { near, ZONE_RADIUS } from './objectives';
import type { Objective } from './types';

export interface SpotRobot {
  id: RobotId;
  team: Team;
  pos: Readonly<Vec3>;
  alive: boolean;
}

/** Is the robot alive where holding interact makes progress (plants or defuses)? */
export function atInteractSpot(objectives: readonly Objective[], r: SpotRobot): boolean {
  if (!r.alive) return false;
  for (const o of objectives) {
    if (o.kind !== 'bomb') continue;
    if (o.team === r.team && o.state === 'carried' && o.carrierId === r.id) {
      for (const t of objectives) if (t.kind === 'bombTarget' && t.team !== null && t.team !== r.team && near(r, t.pos, ZONE_RADIUS)) return true;
    } else if (o.team !== r.team && o.state === 'planted' && near(r, o.pos, ZONE_RADIUS)) return true;
  }
  return false;
}
