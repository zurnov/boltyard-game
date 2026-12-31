// Issue #97: area names in the callout and kill feed lines (client/ui/hud/areaText.ts), and the
// hidden-information rule (#40 / #131): a line a team is shown only ever names the area of a
// position that team's own event cut (sim/netView.ts eventsFor) or its own callout carries, so it
// never tells a team where an enemy hidden from it is.

import { describe, expect, it } from 'vitest';
import { calloutLine, killFeedArea } from '../src/client/ui/hud/areaText';
import type { MapArea } from '../src/shared/maps/types';
import type { RobotId, Team, Vec3 } from '../src/shared/types';
import type { SimEvent } from '../src/sim/events';
import { concealedFrom, eventsFor } from '../src/sim/netView';
import type { RobotSnapshot } from '../src/sim/Robot';
import type { WorldSnapshot } from '../src/sim/World';

/** West half, east half, and a deck over the middle. */
const MAP: { areas: MapArea[] } = {
  areas: [
    { name: 'Gantry', poly: [[-10, -10], [10, -10], [10, 10], [-10, 10]], minY: 3.5 },
    { name: 'Crane Bay', poly: [[-100, -50], [0, -50], [0, 50], [-100, 50]] },
    { name: 'Blue Base', poly: [[0, -50], [100, -50], [100, 50], [0, 50]] },
  ],
};

describe('area names in feed lines', () => {
  it('a callout line says where the callout is', () => {
    expect(calloutLine(MAP, 'You', 'Enemy', [-30, 1, 0])).toBe('You pinged Enemy at Crane Bay');
    expect(calloutLine(MAP, 'Rivet', 'Ammo', [0, 7, 0])).toBe('Rivet pinged Ammo at Gantry');
  });

  it('a callout outside every area, or on a map without areas, says nothing of where', () => {
    expect(calloutLine(MAP, 'You', 'Here', [500, 0, 0])).toBe('You pinged Here');
    expect(calloutLine({}, 'You', 'Here', [0, 0, 0])).toBe('You pinged Here');
  });
});

function bot(id: number, pos: Vec3, o: { veil?: number; alive?: boolean } = {}): RobotSnapshot {
  return { id, pos, alive: o.alive ?? true, weapons: [], effects: { veil: o.veil ?? 0, ping: 0 } } as unknown as RobotSnapshot;
}
const TEAMS: ReadonlyMap<RobotId, Team> = new Map<RobotId, Team>([
  [1, 'red'],
  [2, 'red'],
  [3, 'blue'],
]);

describe('kill feed areas through the per-team event cut', () => {
  // Red 1 alive at x = -60 (Crane Bay); red 2 just wrecked at x = -20 (Crane Bay); blue 3 veiled
  // at x = 40 (Blue Base): more than 45 m from both, so hidden from red.
  const s = { tick: 300, time: 5, robots: [bot(1, [-60, 0, 0]), bot(2, [-20, 0, 0], { alive: false }), bot(3, [40, 0, 0], { veil: 5 })], projectiles: [], devices: [], pickups: [], mode: { objectives: [] } } as unknown as WorldSnapshot;
  const redCut = (ev: SimEvent[]): SimEvent[] => eventsFor([[300, ev]], s, 'red', TEAMS, concealedFrom(s, 'red', TEAMS)).flatMap(([, list]) => list as SimEvent[]);

  it("names the wreck's area, never the hidden killer's", () => {
    expect(concealedFrom(s, 'red', TEAMS).robots).toEqual([3]);
    const events: SimEvent[] = [
      { type: 'damage', targetId: 3, slot: 'body', amount: 4, sourceId: 2, weaponId: 'rivet', pos: [40, 1.5, 0], splash: false },
      { type: 'robotDestroyed', robotId: 2, killerId: 3, assistIds: [], pos: [-20, 1.4, 0], weaponId: 'rivet' },
    ];
    const lines = redCut(events).map((e) => (e.type === 'robotDestroyed' ? killFeedArea(MAP, e) : null)).filter((a) => a !== null);
    expect(lines).toEqual(['Crane Bay']);
  });

  it('a kill feed line has no area for any event but a robot destroyed', () => {
    const hit: SimEvent = { type: 'damage', targetId: 3, slot: 'body', amount: 4, sourceId: 1, weaponId: 'rivet', pos: [40, 1.5, 0], splash: false };
    expect(killFeedArea(MAP, hit)).toBeNull();
  });
});
