// Which map perches (MapDef.perches) a team's bots will climb to: those on their own half of the
// map or in the middle band round x = 0. Shared by the Stage 11 perch rule (BotBrain) and King of
// the Yard's overlookers (modes/hold.ts), and read by the hold-point map test (issue #157).

import type { Team, Vec3 } from '../../shared/types';

/** Half-width (m) of the middle band whose perches both teams' bots use. */
export const PERCH_MIDDLE = 6;

/** Whether `team`'s bots take the perch at `p`: on their own half (red −x, blue +x) or within PERCH_MIDDLE of x = 0. */
export function perchOnSide(p: Readonly<Vec3>, team: Team): boolean {
  return p[0] * (team === 'red' ? -1 : 1) >= -PERCH_MIDDLE;
}
