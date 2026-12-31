// The hold-point contract (King of the Yard, MapDef.holdPoint), for every map that declares
// one, measured on the nav grid (sim/nav/holdMeasure.ts; 9 m/s, ramps and drops only).
// Kept apart from tests/maps.test.ts so it merges cleanly while the old maps are removed there;
// it is the same kind of per-map check and can move into that file as one describe block.

import { describe, expect, it } from 'vitest';
import { getMap, listMaps } from '../src/shared/maps';
import { registerDevMap } from '../src/shared/maps/devMaps';
import { modeFitsMap } from '../src/sim/modes';
import { HOLD_OVERLOOKERS_MAX, holdOverlookPerches } from '../src/sim/modes/hold';
import { HOLD_LEVEL_TOL, HOLD_WAYS_MIN_DEG, holdPointReport } from '../src/sim/nav/holdMeasure';
import { LIFT_DEPENDENT_S } from '../src/sim/nav/measure';
import { World } from '../src/sim/World';
import { spec } from './helpers';

/** The five reworks must each declare a hold point. */
const MUST = ['foundry2', 'gulch2', 'drydock2', 'frostworks2', 'wrenfield2'];
/** Dev maps held to the same contract (registered here on demand): issue #91, the Gulch on sculpted terrain. */
for (const id of ['gulch3']) registerDevMap(id);
/** Seconds the two teams' fastest spawns may differ in reaching the centre. */
const HOLD_FAIR_DIFF = 0.6;
/** Share of the circle that must be walkable floor at the point's level. */
const MIN_FLOOR_SHARE = 0.6;

describe('hold points (King of the Yard)', () => {
  it('each of the five reworks declares one (radius 7–10 m) and offers the mode; maps without one do not', () => {
    for (const id of MUST) {
      const m = getMap(id);
      expect(m.holdPoint, id).toBeDefined();
      expect(m.holdPoint!.radius).toBeGreaterThanOrEqual(7);
      expect(m.holdPoint!.radius).toBeLessThanOrEqual(10);
      expect(modeFitsMap('hold', m)).toBe(true);
    }
    for (const m of listMaps()) if (!m.holdPoint) expect(modeFitsMap('hold', m), m.id).toBe(false);
  });

  for (const m of listMaps().filter((x) => x.holdPoint)) {
    it(`${m.id}: the point is fair, open floor with two ways in for each team`, async () => {
      const w = await World.create({ map: m.id, mode: 'hold', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
      const r = holdPointReport(m, w.nav);
      const at = `${m.id} (${m.holdPoint!.pos.join(', ')}) r ${m.holdPoint!.radius}`;
      // The centre is walkable floor at its declared height, reachable from every spawn by ramp.
      expect(r.centreOnFloor, `${at}: centre on floor`).toBe(true);
      expect(r.unreachable, `${at}: spawns with no ramp route`).toEqual([]);
      // At least 60% of the circle is floor at that level (within HOLD_LEVEL_TOL).
      expect(r.floorShare, `${at}: floor share (±${HOLD_LEVEL_TOL} m)`).toBeGreaterThanOrEqual(MIN_FLOOR_SHARE);
      // Nothing inside: no hazard, no slow ground, no pad, pad landing or lift.
      expect(r.hazardCells, `${at}: hazard`).toBe(0);
      expect(r.slowCells, `${at}: slow`).toBe(0);
      expect(r.traversalCells, `${at}: pad / lift cells`).toBe(0);
      expect(r.traversal, `${at}: pads / landings / lifts`).toEqual([]);
      // Both teams' fastest spawns arrive within 0.6 s of each other.
      expect(r.arrival.red).not.toBeNull();
      expect(r.arrival.blue).not.toBeNull();
      expect(Math.abs(r.arrival.red! - r.arrival.blue!), `${at}: red ${r.arrival.red!.toFixed(2)} s, blue ${r.arrival.blue!.toFixed(2)} s`).toBeLessThanOrEqual(HOLD_FAIR_DIFF);
      // ...measured with every lift shaft shut, and no quicker with the lifts down: neither
      // team's fastest way in depends on a lift's phase (issues 147 and 148).
      for (const t of ['red', 'blue'] as const) {
        const down = r.arrivalLiftsDown[t];
        expect(down, `${at}: ${t} arrival with the lifts down`).not.toBeNull();
        expect(r.arrival[t]! - down!, `${at}: ${t} ${down!.toFixed(2)} s with the lifts down, ${r.arrival[t]!.toFixed(2)} s with the shafts shut`).toBeLessThanOrEqual(LIFT_DEPENDENT_S);
      }
      // Two ways in per team, entering the circle at least 90° apart (the second may not use
      // the first's last 20 m of approach).
      for (const t of ['red', 'blue'] as const) {
        expect(r.ways[t].first, `${at}: ${t} way in`).not.toBeNull();
        expect(r.ways[t].second, `${at}: ${t} second way in`).not.toBeNull();
        expect(r.ways[t].gap!, `${at}: ${t} ways ${r.ways[t].first!.bearing.toFixed(0)}° / ${r.ways[t].second!.bearing.toFixed(0)}°`).toBeGreaterThanOrEqual(HOLD_WAYS_MIN_DEG);
      }
      // Both teams' bots send as many overlookers to perches over the point (issue #157: on
      // Wrenfield every perch near the point lay east of the middle band, so blue sent two of its
      // five up and red held the point with all five; red won two in three).
      const red = holdOverlookPerches(m.holdPoint!.pos, m.perches, 'red');
      const blue = holdOverlookPerches(m.holdPoint!.pos, m.perches, 'blue');
      const sent = (list: unknown[]): number => Math.min(HOLD_OVERLOOKERS_MAX, list.length);
      expect(sent(red), `${at}: overlook perches red ${JSON.stringify(red)}, blue ${JSON.stringify(blue)}`).toBe(sent(blue));
      w.dispose();
    });
  }
});
