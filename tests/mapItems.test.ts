// The map items the lobby's map-pool picker and Custom battle's map list render: id, name,
// size, levels and theme for every map offered. Order and coverage are checked against the real
// registry as rules; the values on hand-built maps worked out by hand.

import { describe, expect, it } from 'vitest';
import { customMapItems, lobbyMapItems, mapItem } from '../src/client/ui/maps/mapItems';
import { BATTLE_MAP_IDS, hasMap, listMaps, type MapDef, type MapPrimitive } from '../src/shared/maps';
import type { Vec3 } from '../src/shared/types';

describe('map items for the pickers', () => {
  // The rule, not today's list: other sessions add maps and change the rotation daily.
  const rotation = BATTLE_MAP_IDS.filter(hasMap);
  const arenas = listMaps()
    .map((m) => m.id)
    .filter((id) => id !== 'testyard');

  it('the lobby offers the rotation first, in rotation order, then every other arena once, never the Test Yard', () => {
    const ids = lobbyMapItems().map((m) => m.id);
    expect(ids.slice(0, rotation.length)).toEqual(rotation);
    expect([...ids].sort()).toEqual([...arenas].sort());
  });

  it('Custom battle offers the same maps in the same order', () => {
    expect(customMapItems().map((m) => m.id)).toEqual(lobbyMapItems().map((m) => m.id));
  });

  it('every map offered has a name, a size, its levels and a theme', () => {
    for (const m of [...lobbyMapItems(), ...customMapItems()]) {
      expect(m.name, m.id).not.toBe('');
      expect(m.theme, m.id).not.toBe('');
      expect(m.size[0] > 0 && m.size[1] > 0, m.id).toBe(true);
      expect(m.levels.length, m.id).toBeGreaterThanOrEqual(1);
    }
  });

  // Size, levels and theme on hand-built maps: the real maps are reworked daily.
  const P = (kind: MapPrimitive['kind'], pos: Vec3, size: Vec3, material = 'floor'): MapPrimitive => ({ kind, pos, size, material });
  function made(primitives: MapPrimitive[], extra: Partial<MapDef> = {}): MapDef {
    const at: Vec3 = [0, 0, 0];
    const both = { red: at, blue: at };
    return {
      id: 'made',
      name: 'Made',
      theme: 'testyard',
      bounds: { minX: -10, maxX: 10, minZ: -5, maxZ: 5 },
      primitives,
      spawns: { red: [at], blue: [at] },
      spawnYaw: { red: 0, blue: 0 },
      bases: both,
      batteries: both,
      bombSpawns: both,
      bombTargets: both,
      pickups: [],
      palette: { sky: '#000000', fog: '#000000', fogNear: 1, fogFar: 2, ambient: '#000000', hemiGround: '#000000', sun: '#ffffff', sunIntensity: 1, sunDir: [0, 1, 0], materials: {} },
      ...extra,
    };
  }

  it('size comes from the bounds, the theme reads as words', () => {
    const m = mapItem(made([]));
    expect([m.id, m.name, m.size, m.theme]).toEqual(['made', 'Made', [20, 10], 'Test yard']);
    expect(mapItem(made([], { theme: 'desert canyon' })).theme).toBe('Desert canyon');
  });

  it('a ramp up to 7 m and a 6 x 6 m pit floor 6 m down make three levels: -6, 0, +7', () => {
    const m = mapItem(made([P('ramp', [0, 3.5, 0], [4, 7, 12]), P('box', [5, -6.5, 0], [6, 1, 6], 'pit')]));
    expect(m.levels).toEqual([-6, 0, 7]);
  });

  it('gable roofs, small sunk pieces and low cover are not levels', () => {
    const roof = { ...P('ramp', [0, 8, 0], [4, 2, 4], 'roof') }; // top 9
    const hole = P('box', [5, -3.5, 0], [2, 1, 2]); // top -3 but only 4 m²
    const cover = P('box', [-5, 1.1, 0], [3, 2.2, 3], 'cover');
    expect(mapItem(made([roof, hole, cover])).levels).toEqual([0]);
  });

  it('a lift and a jump pad reach the upper level; the highest stop counts', () => {
    const m = mapItem(made([], { elevators: [{ pos: [0, 0, 0], size: [4, 0.4, 4], rise: 4.6 }], jumpPads: [{ pos: [3, 0, 0], target: [3, 3.4, 4] }] }));
    expect(m.levels).toEqual([0, 5]);
  });
});
