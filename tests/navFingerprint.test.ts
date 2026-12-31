// Issue #89: terrain changed the nav grid's rules (a slope limit for terrain, terrain exempt from
// NAV_MAX_FLOOR) without changing any map that has no terrain. These pins are the grids of every
// registered map as built before #89's nav changes (511f849's grid code): floors, walkable, hazard, slow, wall
// costs, traversal cells, lift shafts, links and the route tables, byte for byte. Same grids keep
// the fairness numbers, the bots' routes and same-seed matches unchanged.

import { describe, expect, it } from 'vitest';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import type { NavGrid } from '../src/sim/nav/grid';
import { World } from '../src/sim/World';
import { spec } from './helpers';

const PINS: Record<string, string> = {
  testyard: '6264c4c2',
  foundry2: '825f773f', // #94: casting floor -3.5 and pour stage +3.5
  gulch2: '62ab7b29',
  drydock2: 'f451cab3', // #94: loading apron at -3.5
  frostworks2: '6255dcbf', // #93 prism corners; #94 quarry benches -3.5 and spoil terrace +3.5
  wrenfield2: '101f52cd', // #94: the green a bank at +3.5, weirs at -3.5 at the culvert's heads; #157
};

function fingerprint(g: NavGrid): string {
  let h = 0x811c9dc5;
  const eat = (a: ArrayBufferView): void => {
    const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i]!, 0x01000193);
  };
  eat(new Float64Array([g.minX, g.minZ, g.w, g.d, g.layers]));
  for (const a of [g.height, g.ceiling, g.exists, g.walkable, g.hazard, g.slow, g.wallCost, g.traversalCell, g.liftShaft]) eat(a);
  eat(new Float64Array(g.allLinks.flatMap((l) => [l.kind === 'pad' ? 0 : 1, l.index, l.from, l.to, l.cost, ...l.entry, ...l.exit])));
  const t = g.routeTables();
  for (const a of [t.step, t.drop, t.linkStart, t.linkIds, t.wallDist, t.movePredStart, t.movePreds, t.linkPredStart, t.linkPreds]) eat(a);
  return (h >>> 0).toString(16).padStart(8, '0');
}

describe('nav grids of the maps without terrain are byte-identical to before terrain (#89)', () => {
  it('every registered map', async () => {
    const got: Record<string, string> = {};
    for (const id of ['testyard', ...BATTLE_MAP_IDS]) {
      const w = await World.create({ map: id, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
      got[id] = fingerprint(w.nav);
      w.dispose();
    }
    expect(got).toEqual(PINS);
  }, 120_000);
});
