// Issue #89: heightfield terrain. The pure terrain module (src/shared/maps/terrain.ts): baking a
// TerrainDef into heights, sampling them the way Rapier's heightfield triangulates them, the
// heights' hash, snapping ground points onto the terrain and the slope speed policy.

import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { bakeTerrain, slopeSpeedFactor, snapToTerrain, terrainGradientAt, terrainHash, terrainHeightAt, type TerrainDef } from '../src/shared/maps/terrain';
import { getMap, registerMap } from '../src/shared/maps';
import { terrainMaps } from '../src/shared/maps/devMaps';
import { FOUNDRY2 } from '../src/shared/maps/foundry2';
import { TERRAINLAB } from '../src/shared/maps/terrainlab';
import type { MapDef } from '../src/shared/maps/types';
import { Rng } from '../src/shared/rng';
import { G_MAP, initPhysics, Physics } from '../src/sim/physics';

/** 2 × 2 cells of 2 m from (-2, -2); only the centre vertex (0, 0) is raised, to 1 m. */
function tent(): TerrainDef {
  const h = new Float32Array(9);
  h[1 * 3 + 1] = 1;
  return { origin: [-2, -2], cell: 2, cols: 2, rows: 2, heights: h };
}

describe('terrain sampler', () => {
  it('interpolates on the triangles Rapier builds (each cell split from its +x corner to its +z corner)', () => {
    const t = bakeTerrain(tent());
    // Values read off a Rapier heightfield with the same heights (downward rays).
    expect(terrainHeightAt(t, -1.5, -0.5)).toBeCloseTo(0, 5);
    expect(terrainHeightAt(t, 0.5, -0.5)).toBeCloseTo(0.75, 5);
    expect(terrainHeightAt(t, 1, -1)).toBeCloseTo(0.5, 5);
    expect(terrainHeightAt(t, 1.2, -0.8)).toBeCloseTo(0.4, 5);
    expect(terrainHeightAt(t, 0, 0)).toBeCloseTo(1, 5);
    expect(terrainHeightAt(t, 1.2, 1.2)).toBeCloseTo(0, 5);
  });

  it('gives the slope of the triangle under a point', () => {
    const t = bakeTerrain(tent());
    // Cell x 0..2, z -2..0: below its diagonal h = (z + 2) / 2, above it h = 1 - x / 2.
    expect(terrainGradientAt(t, 0.5, -1.5)).toEqual([0, 0.5]);
    expect(terrainGradientAt(t, 1.5, -0.5)).toEqual([-0.5, 0]);
  });
});

describe('slope speed policy', () => {
  it('keeps cos² of the slope going up (what the controller does), all of it going down', () => {
    expect(slopeSpeedFactor(0)).toBe(1);
    expect(slopeSpeedFactor(-0.6)).toBe(1);
    expect(slopeSpeedFactor(0.75)).toBe(0.64); // a 3-4-5 slope: cos = 4/5
    expect(slopeSpeedFactor(0.364)).toBeCloseTo(0.883, 3); // 20°: 12% slower
    expect(slopeSpeedFactor(0.7002075)).toBeCloseTo(0.671, 3); // 35°, the controller's limit
  });
});

describe('ground points on terrain (snapToTerrain)', () => {
  const t = bakeTerrain(TERRAINLAB.terrain!);
  const ground = (p: readonly number[]): number => terrainHeightAt(t, p[0]!, p[2]!);

  it('puts spawns, pick-ups, pads, lifts and the hold point on the baked height', () => {
    for (const p of [...TERRAINLAB.spawns.red, ...TERRAINLAB.spawns.blue]) expect(p[1]).toBe(ground(p));
    const pickups = TERRAINLAB.pickups.filter((p) => p[0] !== 48); // (48, −28) is on the east deck
    expect(pickups.length).toBe(5);
    for (const p of pickups) expect(p[1]).toBe(ground(p));
    const pad = TERRAINLAB.jumpPads![0]!;
    expect(pad.pos[1]).toBe(ground(pad.pos));
    expect(pad.target[1]).toBeCloseTo(9, 5); // on the north shelf
    expect(TERRAINLAB.elevators![0]!.pos[1]).toBe(1); // the levelled ground under the lift
    expect(TERRAINLAB.holdPoint!.pos[1]).toBe(ground(TERRAINLAB.holdPoint!.pos));
    for (const team of ['red', 'blue'] as const) {
      for (const p of [TERRAINLAB.bases[team], TERRAINLAB.batteries[team], TERRAINLAB.bombSpawns[team], TERRAINLAB.bombTargets[team]]) expect(p[1]).toBe(ground(p));
    }
  });

  it('happens when a map is registered, even one not wrapped by hand; a map without terrain registers as it is', () => {
    const id = 'terrain-register-test';
    registerMap({ ...TERRAINLAB, id, pickups: [[0, 0, -28]] });
    expect(getMap(id).pickups).toEqual([[0, 6, -28]]);
    expect(getMap('foundry2')).toBe(FOUNDRY2);
  });

  it('leaves a point standing on something above the ground (a deck) where it is', () => {
    expect(TERRAINLAB.pickups.find((p) => p[0] === 48)).toEqual([48, 5, -28]);
  });

  it('moves points under or over the ground onto it, keeps points on a built top, ignores points off the grid', () => {
    const box = { kind: 'box' as const, pos: [1, 1, 1] as [number, number, number], size: [1, 2, 1] as [number, number, number], material: 'platform' };
    const map = snapToTerrain({ ...TERRAINLAB, terrain: tent(), primitives: [box], pickups: [[0, 0, 0], [0, 3, 0], [1, 2, 1], [1.2, 1.7, 0.8], [10, 0, 10]] });
    expect(map.pickups.map((p) => p.map((v) => Math.round(v * 100) / 100))).toEqual([[0, 1, 0], [0, 1, 0], [1, 2, 1], [1.2, 1.7, 0.8], [10, 0, 10]]);
  });
});

describe('terrain collider', () => {
  it('is one Rapier collider whose surface is exactly what the sampler reads', async () => {
    await initPhysics();
    const rng = new Rng(89);
    const cols = 9;
    const rows = 7;
    const heights = new Float32Array((cols + 1) * (rows + 1)).map(() => rng.range(-3, 6));
    const terrain: TerrainDef = { origin: [-13, 4], cell: 2.5, cols, rows, heights };
    const map = { id: 'terrain-collider-test', primitives: [], terrain } as unknown as MapDef;
    const physics = new Physics();
    physics.addMap(map);
    physics.step();
    const t = bakeTerrain(terrain);
    for (let n = 0; n < 200; n++) {
      const x = rng.range(-13, -13 + cols * 2.5);
      const z = rng.range(4, 4 + rows * 2.5);
      const hit = physics.raycast([x, 50, z], [0, -1, 0], 100, G_MAP);
      expect(hit, `ray at ${x}, ${z}`).not.toBeNull();
      expect(hit!.tag).toMatchObject({ kind: 'map', terrain: true });
      expect(hit!.point[1]).toBeCloseTo(terrainHeightAt(t, x, z), 4);
      const [gx, gz] = terrainGradientAt(t, x, z);
      const len = Math.hypot(gx, 1, gz);
      expect(hit!.normal[0]).toBeCloseTo(-gx / len, 4);
      expect(hit!.normal[1]).toBeCloseTo(1 / len, 4);
      expect(hit!.normal[2]).toBeCloseTo(-gz / len, 4);
    }
    physics.free();
  });
});

describe('terrain collider, rays on whole coordinates', () => {
  // Rapier's heightfield shape lets a ray through when it lies in the vertical plane of a grid
  // line (straight down at a whole z on a whole-metre grid, say); the terrain collider is a
  // trimesh partly for that (sim/physics.ts terrainCollider). Shots and probes there must hit.
  it('hits rays straight down and along the axes at whole and half coordinates', async () => {
    await initPhysics();
    const physics = new Physics();
    physics.addMap(TERRAINLAB);
    physics.step();
    for (let x = -50; x <= 50; x += 0.5) {
      for (const z of [-30, -4, 0, 4, 12.5, 33]) {
        const down = physics.raycast([x, 30, z], [0, -1, 0], 60, G_MAP);
        expect(down, `down at ${x}, ${z}`).not.toBeNull(); // the terrain, or a piece standing on it
      }
    }
    for (const z of [-30, -4, 0, 4]) {
      const along = physics.raycast([-50, 12, z], [1, -0.2, 0], 90, G_MAP);
      expect(along?.tag, `along x at z ${z}`).toMatchObject({ terrain: true });
    }
    for (const x of [-40, -12, 0, 30]) {
      const along = physics.raycast([x, 14, -38], [0, -0.25, 1], 70, G_MAP);
      expect(along?.tag, `along z at x ${x}`).toMatchObject({ terrain: true });
    }
    physics.free();
  });
});

describe('terrain heights are the same bytes everywhere', () => {
  // Issue #92: every map with terrain pins its hash next to its ground (TerrainDef.hash); a change
  // to the ground or to how it bakes shows in the map's own diff.
  it('bakes every map with terrain to the hash it pins', () => {
    const maps = terrainMaps();
    expect(maps.map((m) => m.id)).toContain('terrainlab');
    for (const m of maps) {
      expect(m.terrain!.hash, `${m.id} pins no terrain hash`).toMatch(/^[0-9a-f]{8}$/);
      expect(terrainHash(bakeTerrain(m.terrain!)), m.id).toBe(m.terrain!.hash);
    }
  });

  it('a worker thread bakes the same bytes for every map with terrain', async () => {
    const there = await new Promise<[string, string][]>((resolve, reject) => {
      const w = new Worker(new URL('./fixtures/terrainHashWorker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
      w.once('message', (m: [string, string][]) => {
        resolve(m);
        void w.terminate();
      });
      w.once('error', reject);
    });
    expect(there.map(([id]) => id)).toContain('terrainlab');
    for (const [id, hash] of there) expect(hash, id).toBe(terrainMaps().find((m) => m.id === id)!.terrain!.hash);
  });

  it('changes when a single height changes by the smallest float32 step, or the grid moves', () => {
    const def = tent();
    const a = terrainHash(bakeTerrain(def));
    const h = new Float32Array(def.heights as Float32Array);
    h[4] = Math.fround(1 + 2 ** -23);
    expect(terrainHash(bakeTerrain({ ...def, heights: h }))).not.toBe(a);
    expect(terrainHash(bakeTerrain({ ...def, cell: 2.5 }))).not.toBe(a);
    expect(terrainHash(bakeTerrain({ ...def, origin: [-2, -1] }))).not.toBe(a);
  });
});
