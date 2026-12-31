// A 60 × 20 m test map (issue #89) with known travel times: flat terrain at 0 for x < 0, one
// uniform slope of grade 3/8 (20.6°) from x = 0 to x = 16, flat at 6 m beyond. Every break lies on
// a vertex, so the ground is exactly three planes. Never registered in the game's map registry.

import { span } from '../../src/shared/maps/kit';
import { snapToTerrain } from '../../src/shared/maps/terrain';
import type { MapDef } from '../../src/shared/maps/types';

export const SLOPE_GRADE = 0.375;
const COLS = 32;
const ROWS = 12;

export const TERRAIN_SLOPE: MapDef = snapToTerrain({
  id: 'fixture-terrain-slope',
  name: 'Terrain slope (fixture)',
  theme: 'blockout',
  bounds: { minX: -30, maxX: 30, minZ: -10, maxZ: 10 },
  terrain: {
    origin: [-32, -12],
    cell: 2,
    cols: COLS,
    rows: ROWS,
    heights: () => {
      const out = new Float32Array((COLS + 1) * (ROWS + 1));
      for (let r = 0; r <= ROWS; r++) {
        for (let c = 0; c <= COLS; c++) out[r * (COLS + 1) + c] = Math.min(6, Math.max(0, SLOPE_GRADE * (-32 + 2 * c)));
      }
      return out;
    },
  },
  primitives: [
    span(-31, 31, 10, 11, 14, 'wall', -2),
    span(-31, 31, -11, -10, 14, 'wall', -2),
    span(30, 31, -10, 10, 14, 'wall', -2),
    span(-31, -30, -10, 10, 14, 'wall', -2),
  ],
  spawns: { red: [[-25, 0, 0], [-25, 0, -3], [-25, 0, 3], [-27, 0, -6], [-27, 0, 6]], blue: [[25, 0, 0], [25, 0, -3], [25, 0, 3], [27, 0, -6], [27, 0, 6]] },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: [-26, 0, 0], blue: [26, 0, 0] },
  batteries: { red: [-28, 0, 0], blue: [28, 0, 0] },
  bombSpawns: { red: [-28, 0, -8], blue: [28, 0, 8] },
  bombTargets: { red: [-28, 0, 8], blue: [28, 0, -8] },
  pickups: [[0, 0, 0]],
  palette: {
    sky: '#9fb0bf',
    fog: '#8d9aa6',
    fogNear: 70,
    fogFar: 200,
    ambient: '#717c86',
    hemiGround: '#4a4636',
    sun: '#fff0d8',
    sunIntensity: 2,
    sunDir: [-0.4, 1, 0.3],
    materials: { terrain: '#7d8a5a', wall: '#7c746a' },
  },
});
