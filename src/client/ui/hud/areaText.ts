// Issue #97: area names (MapDef.areas) in the feed lines. Pure (no DOM).
//
// Hidden information (#40 / #131): a line only ever names the area of a position the client was
// sent for its own team: its team's callout, or a robotDestroyed event from its team's event cut
// (sim/netView.ts eventsFor), whose position is the wreck's, and a wreck is never hidden. The
// killer's area is never named: the killer may be an enemy the team is not told the position of.

import { areaAt } from '../../../shared/maps/areas';
import type { MapDef } from '../../../shared/maps/types';
import type { Vec3 } from '../../../shared/types';
import type { SimEvent } from '../../../sim/events';

/** The area name at p, or null. */
function areaName(map: Pick<MapDef, 'areas'>, p: Readonly<Vec3>): string | null {
  return areaAt(map, p[0], p[1], p[2])?.name ?? null;
}

/** "<who> pinged <label>", with " at <area>" where the callout lies in one. */
export function calloutLine(map: Pick<MapDef, 'areas'>, who: string, label: string, pos: Readonly<Vec3>): string {
  const at = areaName(map, pos);
  return at ? `${who} pinged ${label} at ${at}` : `${who} pinged ${label}`;
}

/** The area a kill feed line names for an event: the wreck's, for a robot destroyed; else null. */
export function killFeedArea(map: Pick<MapDef, 'areas'>, e: SimEvent): string | null {
  return e.type === 'robotDestroyed' ? areaName(map, e.pos) : null;
}
