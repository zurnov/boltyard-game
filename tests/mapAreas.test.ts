// Issue #97: named map areas (MapDef.areas) and the pure point → area lookup the HUD, the
// callout feed and the kill feed read (src/shared/maps/areas.ts).

import { beforeAll, describe, expect, it } from 'vitest';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { areaAt } from '../src/shared/maps/areas';
import { registerDevMap } from '../src/shared/maps/devMaps';
import { GULCH3, groundAt } from '../src/shared/maps/gulch3';
import type { MapArea } from '../src/shared/maps/types';
import { World } from '../src/sim/World';

const name = (areas: MapArea[], x: number, y: number, z: number): string | null => areaAt({ areas }, x, y, z)?.name ?? null;

describe('areaAt: the area a point is in', () => {
  it('finds a point inside a concave outline and nothing in its notch or outside it', () => {
    // An L: the square 0..20 × 0..20 without its north-east quarter (10..20 × 10..20).
    const L: MapArea = { name: 'Crane Bay', poly: [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]] };
    expect(name([L], 5, 0, 5)).toBe('Crane Bay');
    expect(name([L], 15, 0, 5)).toBe('Crane Bay');
    expect(name([L], 5, 0, 15)).toBe('Crane Bay');
    expect(name([L], 15, 0, 15)).toBeNull();
    expect(name([L], -3, 0, 5)).toBeNull();
    expect(name([L], 5, 0, 25)).toBeNull();
  });

  it('tells stacked floors apart by height: a deck over a yard over a pit, the first area that matches winning', () => {
    const square: [number, number][] = [[0, 0], [40, 0], [40, 40], [0, 40]];
    const areas: MapArea[] = [
      { name: 'Slag Pit', poly: square, maxY: -2 },
      { name: 'Gantry', poly: [[10, 10], [30, 10], [30, 30], [10, 30]], minY: 3.5 },
      // no band: everything else over the square, high or low, that nothing above claimed
      { name: 'Pour Yard', poly: square },
    ];
    expect(name(areas, 20, -7, 20)).toBe('Slag Pit');
    expect(name(areas, 20, 0, 20)).toBe('Pour Yard');
    expect(name(areas, 20, 7, 20)).toBe('Gantry');
    expect(name(areas, 20, 10.5, 20)).toBe('Gantry'); // a robot jumping off the deck
    expect(name(areas, 5, 7, 5)).toBe('Pour Yard'); // up a wall beside the deck
    // the bounds of a band: minY is in it, maxY is not
    expect(name(areas, 20, 3.5, 20)).toBe('Gantry');
    expect(name(areas, 20, -2, 20)).toBe('Pour Yard');
  });
});

describe('areas on terrain (gulch3): stacked floors told apart by height over the ground', () => {
  // The Rail bridge deck (top at 0) over the Bridge pool, the Trestle (+7) over the South gorge:
  // the ground under each (the map's own groundAt), and a wreck's middle 1.5 m over it, is the
  // bed's; the deck is the crossing's.
  const at = (x: number, y: number, z: number): string | null => areaAt(GULCH3, x, y, z)?.name ?? null;
  it.each([
    [0, 0],
    [-8, 4],
    [5, -6],
  ])('under and on the Rail bridge at x %d, z %d', (x, z) => {
    expect(groundAt(x, z)).toBeLessThan(-5);
    expect(at(x, groundAt(x, z), z)).toBe('Bridge Pool');
    expect(at(x, groundAt(x, z) + 1.5, z)).toBe('Bridge Pool');
    expect(at(x, 0, z)).toBe('Rail Bridge');
    expect(at(x, 1.5, z)).toBe('Rail Bridge');
  });
  it.each([
    [8, -60],
    [4, -64],
    [12, -57],
  ])('under and on the Trestle at x %d, z %d', (x, z) => {
    expect(groundAt(x, z)).toBeLessThan(-5);
    expect(at(x, groundAt(x, z), z)).toBe('South Gorge');
    expect(at(x, groundAt(x, z) + 1.5, z)).toBe('South Gorge');
    expect(at(x, 7, z)).toBe('Trestle');
  });
});

/** The rotation and the Gulch on terrain (a dev map the owner plays). */
const AREA_MAPS = [...BATTLE_MAP_IDS, 'gulch3'];
for (const id of AREA_MAPS) registerDevMap(id);

/**
 * Place names on each map's sign boards (the themes' board tables under
 * client/render/world/dressing/large/themes/) that must be area names, word for word.
 */
const SIGNED: Record<string, string[]> = {
  foundry2: ['Casting Hall', 'Pattern Shop', 'Ladle House', 'Furnace', 'Crane Bay', 'Slag Pit', 'Pump House', 'Loading Dock'],
  gulch2: ['Cinder Flats', 'Steam Row', 'Ore Barn', 'Coal Tipple', 'Scale House', 'Gang House', 'Yard Office', 'Engine House', 'Pump Shed', 'The Ford'],
  drydock2: ['Customs House', 'Fuel Depot', 'Keel Tunnel', 'Harbour Office', 'Traffic Control', 'Bridge Foot', 'Fuel Farm'],
  frostworks2: ['Crusher House', 'Icebore', 'Hopper', 'Ice Shelf', 'Winch House', 'Settling Ponds', 'Sorting Yard', 'The Pit'],
  wrenfield2: ['Post Office', 'Memorial Hall', 'Market Hall', 'Wren Mill', 'Wren Garage', 'Bandstand', 'High Street', 'Church Lane', 'The Square', 'The Green'],
  gulch3: [],
};
/** Fewest walkable nav nodes (1 m cells) an area must hold: none is hidden behind the areas before it. */
const MIN_NODES = 25;

describe.each(AREA_MAPS)('areas of %s', (id) => {
  let world: World;
  beforeAll(async () => {
    world = await World.create({ map: id, mode: 'tdm', players: [], seed: 1 });
  });

  it('every walkable nav node lies in exactly one area (the first in order that holds it), and every area holds walkable floor of its own', () => {
    const m = world.map;
    const g = world.nav;
    const areas = m.areas ?? [];
    expect(areas.length).toBeGreaterThan(0);
    const counts = new Map<MapArea, number>(areas.map((a) => [a, 0]));
    const lost: string[] = [];
    for (let k = 0; k < g.size; k++) {
      if (!g.walkable[k]) continue;
      const c = g.centerOf(k);
      const a = areaAt(m, c[0], c[1], c[2]);
      if (a) counts.set(a, counts.get(a)! + 1);
      else if (lost.length < 10) lost.push(`(${c[0]}, ${c[1].toFixed(1)}, ${c[2]})`);
    }
    expect(lost, 'walkable nodes in no area (npx tsx scripts/map-areas.ts shows them)').toEqual([]);
    const empty = areas.filter((a) => counts.get(a)! < MIN_NODES).map((a) => `${a.name}: ${counts.get(a)}`);
    expect(empty, 'areas with (almost) no floor of their own').toEqual([]);
  });

  it('names are unique, short, title case, and include every place a sign board names', () => {
    const names = (world.map.areas ?? []).map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) {
      expect(n.length, n).toBeLessThanOrEqual(18);
      expect(n, n).toMatch(/^[A-Z0-9][\w'’]*( [A-Z0-9&][\w'’]*)*$/);
    }
    for (const s of SIGNED[id] ?? []) expect(names, `sign "${s}"`).toContain(s);
  });
});
